FROM python:3.10-slim

# 1. System Dependencies + Vulkan + SPIRV
RUN apt-get update && apt-get install -y --fix-missing \
    curl wget git \
    build-essential cmake ninja-build pkg-config \
    libvulkan1 libvulkan-dev vulkan-tools mesa-vulkan-drivers \
    spirv-headers spirv-tools \
    glslc \
    libsqlite3-dev dnsutils iputils-ping \
    && rm -rf /var/lib/apt/lists/* \ 
    nano \
    net-tools \
    htop  

# Verify glslc exists
RUN glslc --version

# 2. Install Python dependencies
WORKDIR /app
COPY requirements.txt ./
RUN grep -v "llama-cpp-python" requirements.txt > requirements.no-llama.txt && \
    pip install --no-cache-dir --timeout=100 -r requirements.no-llama.txt && \
    pip install --no-cache-dir git+https://github.com/ahmetoner/fastapi-offline-swagger-ui

# 3. Install llama-cpp-python with Vulkan support
RUN CMAKE_ARGS="-DGGML_VULKAN=ON" pip install --no-cache-dir llama-cpp-python

# 4. Copy the rest of the application
COPY . .

# 5. Create runtime directories
RUN mkdir -p /logs /mnt/llm_models /app/chroma_db

# 6. Environment defaults
ENV PYTHONUNBUFFERED=1 \
    LOG_FILEPATH=/logs \
    LLM_MODEL_PATH=/mnt/llm_models/LLM_Models \
    VISION_MODEL_PATH=/mnt/llm_models/LLM_Models/Vision_Models \
    ORCH_CHROMA_DIR=/app/chroma_db

# 7. Expose and run
EXPOSE 8000
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000"]
