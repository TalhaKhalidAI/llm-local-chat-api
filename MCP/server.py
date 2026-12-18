import os
import json
import httpx
import asyncio
import logging
import tempfile
import signal
from typing import Optional
from dotenv import load_dotenv
#from mcp.server.fastmcp import FastMCP
from mcp.server.mcpserver import MCPServer

# ==========================================
# LOGGING SETUP
# ==========================================
logging.basicConfig(
    level=logging.INFO,
    format='%(asctime)s - %(name)s - %(levelname)s - %(message)s'
)
logger = logging.getLogger("MCP-Orchestrator")

# ==========================================
# ENV SETUP
# ==========================================
load_dotenv()

API_BASE_URL = os.getenv("API_BASE_URL", "http://localhost:8000/app/v1")
AUTH_TOKEN = os.getenv("AUTH_TOKEN", "")
DEFAULT_MODEL = os.getenv("DEFAULT_MODEL", "Meta-Llama-3.1-8B-Instruct-Q4_K_M.gguf")
API_TIMEOUT = float(os.getenv("API_TIMEOUT", "180"))

# ==========================================
# MCP SERVER INIT
# ==========================================
#mcp = FastMCP("Local-AI-Orchestrator")
mcp = MCPServer("Local-AI-Orchestrator", version="1.0.0")

_client: Optional[httpx.AsyncClient] = None
_client_lock = asyncio.Lock()

# ==========================================
# HTTP CLIENT (Thread-Safe & Pooled)
# ==========================================
async def get_client() -> httpx.AsyncClient:
    global _client
    async with _client_lock:
        if _client is None or _client.is_closed:
            headers = {"Accept": "application/json"}
            if AUTH_TOKEN and AUTH_TOKEN.strip() != "":
                headers["Authorization"] = f"Bearer {AUTH_TOKEN}"
                
            _client = httpx.AsyncClient(
                base_url=API_BASE_URL,
                headers=headers,
                timeout=httpx.Timeout(API_TIMEOUT),
                limits=httpx.Limits(max_keepalive_connections=10, max_connections=20),
            )
        return _client

# ==========================================
# TOOL 1: NORMAL CHAT
# ==========================================
@mcp.tool()
async def chat_with_ai(
    prompt: str,
    model: str = DEFAULT_MODEL,
    use_web: bool = False,
    use_rag: bool = False,
    temperature: float = 0.3,
    max_tokens: int = 2048
) -> str:
    """
    Send a message to the local AI Orchestrator for normal chatting, reasoning, or web search.
    
    Args:
        prompt: The user's question or instruction.
        model: The LLM model to use.
        use_web: Set to True to enable live internet search.
        use_rag: Set to True to search uploaded local documents.
        temperature: AI creativity level (0.0 to 1.0).
        max_tokens: Maximum tokens to generate.
    """
    client = await get_client()
    payload = {
        "model": model,
        "messages": [{"role": "user", "content": prompt}],
        "temperature": temperature,
        "max_tokens": max_tokens,
        "use_web": use_web,
        "use_rag": use_rag,
        "stream": False,
        "agentic_mode": True
    }
    
    try:
        logger.info(f"Sending chat request to Orchestrator (Model: {model}, Web: {use_web}, RAG: {use_rag})")
        resp = await client.post("/chat/completions", json=payload)
        resp.raise_for_status()
        result = resp.json()
        
        return result["choices"][0]["message"]["content"]
    except httpx.HTTPStatusError as e:
        logger.error(f"HTTP Error: {e.response.text}")
        return f"❌ API Error ({e.response.status_code}): {e.response.text}"
    except Exception as e:
        logger.error(f"Network Error: {str(e)}")
        return f"❌ Network Error: {str(e)}"

# ==========================================
# TOOL 2: CODE/DOC ANALYSIS (AST Parser Trigger)
# ==========================================
@mcp.tool()
async def analyze_code_or_file(
    code_or_text: str,
    user_query: str,
    filename_hint: str = "uploaded_code.py",
    model: str = DEFAULT_MODEL
) -> str:
    """
    Analyze code or text using the Orchestrator's Auto AST Parser and RAG pipeline.
    The text is saved to a temporary file to trigger language-specific parsing (AST for code, OCR for PDFs).
    
    Args:
        code_or_text: The actual code or text content from the IDE.
        user_query: What you want to know about this code/text.
        filename_hint: Original filename with extension (e.g., 'main.py', 'report.pdf') so the AST parser knows the language.
        model: The LLM model to use.
    """
    # 🛡️ Input size limit to prevent memory crash
    MAX_CHARS = 40000
    if len(code_or_text) > MAX_CHARS:
        code_or_text = code_or_text[:MAX_CHARS] + "\n\n... [TRUNCATED: File too large, showing first 40k chars] ..."
        logger.warning("Code input truncated to prevent buffer overflow.")

    client = await get_client()
    tmp_path = None
    
    try:
        # 🛡️ Save to temporary file to trigger AST/File parsers
        suffix = os.path.splitext(filename_hint)[1] or ".txt"
        with tempfile.NamedTemporaryFile(mode='w', suffix=suffix, delete=False, encoding='utf-8') as tmp:
            tmp.write(code_or_text)
            tmp_path = tmp.name
        
        logger.info(f"Temporary file created for AST parsing: {tmp_path}")
        
        with open(tmp_path, "rb") as f:
            files = {"image": (filename_hint, f, "application/octet-stream")}
            data = {
                "model": model,
                "prompt": user_query,
                "use_rag": "true",
                "agentic_mode": "true"
            }
            
            # 🎯 Use /upload endpoint to trigger AST parser
            logger.info(f"Sending multipart request to Orchestrator for: {filename_hint}")
            resp = await client.post("/chat/completions/upload", data=data, files=files)
            resp.raise_for_status()
            result = resp.json()
            
            content = result["choices"][0]["message"]["content"]
            
            # Append citations if AST/RAG found anything
            citations = result.get("citations", [])
            if citations:
                content += "\n\n**📚 Analyzed Context:**\n"
                for c in citations:
                    content += f"- {c.get('title', 'Code Snippet')} ({c.get('url_or_path', '')})\n"
            return content
            
    except httpx.HTTPStatusError as e:
        logger.error(f"HTTP Error: {e.response.text}")
        return f"❌ API Error ({e.response.status_code}): {e.response.text}"
    except Exception as e:
        logger.error(f"Analysis Failed: {str(e)}")
        return f"❌ Failed to analyze code: {str(e)}"
    finally:
        # 🧹 GUARANTEED CLEANUP: Temp file hamesha delete hogi
        if tmp_path and os.path.exists(tmp_path):
            try:
                os.remove(tmp_path)
                logger.info(f"Temporary file deleted: {tmp_path}")
            except Exception as cleanup_err:
                logger.warning(f"Failed to delete temp file {tmp_path}: {cleanup_err}")

# ==========================================
# TOOL 3: WEB SEARCH ONLY
# ==========================================
@mcp.tool()
async def search_web_live(query: str) -> str:
    """
    Force a live web search using the Orchestrator's Meta-Search.
    """
    return await chat_with_ai(
        prompt=f"Search the internet and summarize the latest information about: {query}",
        use_web=True,
        use_rag=False,
        temperature=0.1
    )

# ==========================================
# TOOL 4: SYSTEM HEALTH
# ==========================================
@mcp.tool()
async def get_system_status() -> str:
    """
    Check the health and active model of the Orchestrator backend.
    """
    client = await get_client()
    try:
        resp = await client.get("/active_model")
        resp.raise_for_status()
        return json.dumps(resp.json(), indent=2)
    except Exception as e:
        return f"❌ Backend unreachable: {str(e)}"

# ==========================================
# GRACEFUL SHUTDOWN (IDE Stability)
# ==========================================
def handle_sigterm(*args):
    logger.info("SIGTERM received. Shutting down MCP server gracefully...")
    raise SystemExit(0)

if __name__ == "__main__":
    signal.signal(signal.SIGTERM, handle_sigterm)
    logger.info("🚀 MCP Server started. Waiting for IDE tool calls...")
    logger.info(f"🔗 Connected to Backend: {API_BASE_URL}")
    mcp.run(transport="stdio")
