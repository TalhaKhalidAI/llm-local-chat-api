#!/usr/bin/env python3
"""
Standalone Live Integration Test Suite for ALL New LLM Chat, Persistence,
Messages Hierarchy, Model Lifecycle & Vector History RBAC Changes:

  1. Model Lifecycle & Directory Listing RBAC (8 endpoints):
       - GET  /app/v1/active_model & /vision/active_model (login required; normal user OK)
       - GET  /app/v1/models & /vision/models (Admin OR promoted + admin.models.view)
       - POST /app/v1/load_model, /unload_model, /vision/load_model, /vision/unload_model
         (Admin OR promoted + admin.models.load/unload)
       - Loads `Meta-Llama-3.1-8B-Instruct-Q4_K_M.gguf` and verifies active_model
  2. Authenticated Chat Auto-Persistence (3 endpoints, no manual user_id/session_id inputs):
       - POST /app/v1/chat/completions (1st-msg auto-create Project+Conv+Messages+Usage,
         follow-up same IDs + parent chaining, IDOR 403, missing conv 404, SSE streaming)
       - POST /app/v1/chat/completions/upload (file upload + continuation)
       - POST /app/v1/chat/completions/code (custom Project + custom_instructions + continuation)
  3. Messages Full Nested Hierarchy (`GET /app/v1/messages/`):
       - `{user_id: {project_id: {conversation_id: {message_id: {... + tool_calls + citations + usage_ledger}}}}}`
       - Normal user own-only (403 on others), Sole Admin all users & filters
  4. Vector History View & Search RBAC (`GET /app/v1/history`, `GET /app/v1/history/search`):
       - Normal user own-only & strict metadata.user_id filtering (403 on others & web_cache)
       - Promoted (`admin.users.promote` + `admin.history.view` + `referred_account_ids`)
         sees ONLY self + assigned users (403 on unassigned, Sole Admin, web_cache)
       - Sole Admin sees anyone/all + web_cache
  5. Vector History Delete RBAC (`DELETE /app/v1/history/{session_id}`, `DELETE /app/v1/history`):
       - `DELETE /app/v1/history` -> Sole Admin ONLY (403 for normal & promoted users)
       - `DELETE /app/v1/history/{session_id}` -> normal user own-only (idempotent), Sole Admin anyone

Usage:
  uv run tests/test_llm_chat_rbac_and_persistence.py
  # or from tests/: uv run test_llm_chat_rbac_and_persistence.py
"""

import argparse
import io
import sys
import time
import uuid
from typing import Any, Dict, List
import httpx

BASE_URL = "http://localhost:8000"
MODEL_NAME = "Meta-Llama-3.1-8B-Instruct-Q4_K_M.gguf"
ADMIN_TOKEN = (
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9."
    "eyJzdWIiOiJhZG1pbiIsInVzZXJfaWQiOjEsImVtYWlsIjoiYWRtaW5AZXhhbXBsZS5jb20iLCJyb2xlIjoiYWRtaW4iLCJleHAiOjE3OTU5NTIzNTAsImlhdCI6MTc5NTg2NTk1MCwianRpIjoiMTQ3ZWMzNTMtN2E4YS00NGE5LWE2YjktZjBkZTJjYWU1ZWQ0IiwidHlwZSI6ImFjY2VzcyJ9."
    "jtzD-uMyPvsygNqfV7c6dS8m_9FP_2atnYiP5KeXj2k"
)


class LiveLlmRbacPersistenceTester:
    def __init__(self, base_url: str, admin_token: str, model_name: str):
        self.base_url = base_url.rstrip("/")
        self.model_name = model_name
        self.admin_headers = {"Authorization": f"Bearer {admin_token}"}
        self.client = httpx.Client(base_url=self.base_url, timeout=120.0)
        self.created_user_ids: List[int] = []
        self.passed = 0
        self.failed = 0

    def close(self) -> None:
        self.client.close()

    def req(self, method: str, path: str, **kwargs: Any) -> httpx.Response:
        """Send HTTP request with automatic retry on live 100/min Redis rate-limit (429)."""
        resp = self.client.request(method, path, **kwargs)
        if resp.status_code == 429:
            retry_after = int(resp.headers.get("Retry-After", "0") or 0)
            wait_s = (
                max(1, min(retry_after + 1, 65))
                if retry_after > 0
                else max(1, 61 - (int(time.time()) % 60))
            )
            print(
                f"  [RATE-LIMIT 429] Waiting {wait_s}s for next window on {method} {path}..."
            )
            time.sleep(wait_s)
            resp = self.client.request(method, path, **kwargs)
        return resp

    def check(self, name: str, condition: bool, detail: str = "") -> None:
        if condition:
            self.passed += 1
            print(f"  [PASS] {name}")
        else:
            self.failed += 1
            print(f"  [FAIL] {name} -- {detail}")

    def signup_and_login(self, prefix: str, suffix: str) -> Dict[str, Any]:
        username = f"{prefix}_{suffix}"
        email = f"{username}@example.com"
        password = "TestUser@1234"

        r_up = self.req(
            "POST",
            "/app/v1/users/signup",
            json={
                "username": username,
                "email": email,
                "password": password,
                "full_name": f"Test {prefix}",
            },
        )
        assert r_up.status_code == 201, f"Signup failed for {username}: {r_up.status_code} {r_up.text}"
        user_id = r_up.json()["user"]["id"]
        self.created_user_ids.append(user_id)

        r_in = self.req(
            "POST",
            "/app/v1/users/login",
            json={"username": username, "password": password},
        )
        assert r_in.status_code == 200, f"Login failed for {username}: {r_in.status_code} {r_in.text}"
        token = r_in.json()["access_token"]
        return {
            "id": user_id,
            "username": username,
            "email": email,
            "token": token,
            "headers": {"Authorization": f"Bearer {token}"},
        }

    def set_perms(
        self,
        user_id: int,
        perms: Dict[str, bool],
        referred_account_ids: List[int] | None = None,
    ) -> httpx.Response:
        body: Dict[str, Any] = {"user_id": user_id, "permissions": perms}
        if referred_account_ids is not None:
            body["referred_account_ids"] = referred_account_ids
        return self.req(
            "POST",
            "/app/v1/admin/set_permissions",
            headers=self.admin_headers,
            json=body,
        )

    def run_all(self) -> int:
        suffix = str(int(time.time()))[-6:]

        print("\n=== 0. SERVER HEALTH, ADMIN AUTH & USER SETUP ===")
        r_health = self.req("GET", "/health")
        self.check("GET /health -> 200", r_health.status_code == 200, r_health.text)
        if r_health.status_code != 200:
            return 1

        r_me = self.req("GET", "/app/v1/users/me", headers=self.admin_headers)
        self.check("Sole Admin authenticated", r_me.status_code == 200, r_me.text)
        if r_me.status_code != 200:
            print("  [ERROR] Update ADMIN_TOKEN at top of script with a valid Sole Admin JWT.")
            return 1
        admin_id = r_me.json()["id"]

        alice = self.signup_and_login("llm_alice", suffix)
        bob = self.signup_and_login("llm_bob", suffix)
        prom_only = self.signup_and_login("llm_prom", suffix)
        nogate = self.signup_and_login("llm_nogate", suffix)
        mod_viewer = self.signup_and_login("llm_mview", suffix)
        hist_viewer = self.signup_and_login("llm_hview", suffix)
        prom_del = self.signup_and_login("llm_pdel", suffix)
        print(
            f"  Created users: admin={admin_id}, alice={alice['id']}, bob={bob['id']}, "
            f"prom_only={prom_only['id']}, nogate={nogate['id']}, mod_viewer={mod_viewer['id']}, "
            f"hist_viewer={hist_viewer['id']}, prom_del={prom_del['id']}"
        )

        # Grant granular test permissions
        assert self.set_perms(prom_only["id"], {"admin.users.promote": True}).status_code == 200
        assert self.set_perms(
            nogate["id"],
            {
                "admin.models.view": True,
                "admin.models.load": True,
                "admin.models.unload": True,
                "admin.history.view": True,
            },
        ).status_code == 200
        assert self.set_perms(
            mod_viewer["id"],
            {"admin.users.promote": True, "admin.models.view": True},
        ).status_code == 200
        r_hv = self.set_perms(
            hist_viewer["id"],
            {"admin.users.promote": True, "admin.history.view": True},
            referred_account_ids=[alice["id"]],
        )
        self.check(
            "Admin assigns admin.users.promote + admin.history.view + referred_account_ids=[alice]",
            r_hv.status_code == 200 and r_hv.json().get("referred_account_ids") == [alice["id"]],
            f"{r_hv.status_code} {r_hv.text}",
        )
        # Confirm Admin cannot assign Sole Admin as referred_account_id
        r_ref_adm = self.set_perms(
            hist_viewer["id"],
            {"admin.users.promote": True, "admin.history.view": True},
            referred_account_ids=[admin_id],
        )
        self.check(
            "Cannot assign Sole Admin in referred_account_ids -> 403",
            r_ref_adm.status_code == 403,
            f"got {r_ref_adm.status_code} {r_ref_adm.text}",
        )
        assert self.set_perms(
            prom_del["id"],
            {"admin.users.promote": True, "admin.users.delete": True},
        ).status_code == 200

        # =====================================================================
        # 1. MODEL LIFECYCLE & DIRECTORY LISTING RBAC (8 ENDPOINTS) + LOAD MODEL
        # =====================================================================
        print(f"\n=== 1. MODEL ENDPOINTS RBAC & LOAD {self.model_name} ===")
        model_eps = [
            ("GET", "/app/v1/active_model", {}),
            ("GET", "/app/v1/vision/active_model", {}),
            ("GET", "/app/v1/models", {}),
            ("GET", "/app/v1/vision/models", {}),
            ("POST", f"/app/v1/load_model?model_name={self.model_name}", {}),
            ("POST", "/app/v1/unload_model", {}),
            ("POST", "/app/v1/vision/load_model", {"data": {}}),
            ("POST", "/app/v1/vision/unload_model", {}),
        ]
        for m, p, kw in model_eps:
            r = self.req(m, p, **kw)
            self.check(f"Unauth {m} {p.split('?')[0]} -> 401", r.status_code == 401, f"got {r.status_code}")

        for idx, (m, p, kw) in enumerate(model_eps):
            r = self.req(m, p, headers=alice["headers"], **kw)
            exp = 200 if idx < 2 else 403
            self.check(
                f"Normal user {m} {p.split('?')[0]} -> {exp}",
                r.status_code == exp,
                f"got {r.status_code} {r.text[:160]}",
            )

        for label, u in (("Promoted-only", prom_only), ("No-gatekeeper", nogate)):
            for m, p, kw in model_eps[2:]:
                r = self.req(m, p, headers=u["headers"], **kw)
                self.check(
                    f"{label} {m} {p.split('?')[0]} -> 403",
                    r.status_code == 403,
                    f"got {r.status_code}",
                )

        # mod_viewer (promote + admin.models.view) -> dir list 200, load/unload 403
        for idx, (m, p, kw) in enumerate(model_eps[2:], start=2):
            r = self.req(m, p, headers=mod_viewer["headers"], **kw)
            exp = 200 if idx < 4 else 403
            self.check(
                f"Promoted+models.view {m} {p.split('?')[0]} -> {exp}",
                r.status_code == exp,
                f"got {r.status_code}",
            )

        # Sole Admin lists models & loads Meta-Llama-3.1-8B-Instruct-Q4_K_M.gguf
        r_dir = self.req("GET", "/app/v1/models", headers=self.admin_headers)
        dir_ids = [x.get("id") for x in (r_dir.json().get("data") or [])] if r_dir.status_code == 200 else []
        self.check(
            f"Admin GET /models -> 200 & contains {self.model_name}",
            r_dir.status_code == 200 and self.model_name in dir_ids,
            f"status={r_dir.status_code} found={dir_ids}",
        )
        r_vdir = self.req("GET", "/app/v1/vision/models", headers=self.admin_headers)
        self.check("Admin GET /vision/models -> 200", r_vdir.status_code == 200, f"got {r_vdir.status_code}")

        print(f"  Loading model '{self.model_name}' via Sole Admin (cold disk load may take a few minutes)...")
        r_load = self.req(
            "POST",
            f"/app/v1/load_model?model_name={self.model_name}",
            headers=self.admin_headers,
            timeout=360.0,
        )
        self.check(
            f"Admin POST /load_model ({self.model_name}) -> 200 & ready=True",
            r_load.status_code == 200 and r_load.json().get("ready") is True,
            f"got {r_load.status_code} {r_load.text[:250]}",
        )
        if r_load.status_code != 200:
            return 1

        r_act = self.req("GET", "/app/v1/active_model", headers=alice["headers"])
        self.check(
            f"Normal user GET /active_model sees '{self.model_name}'",
            r_act.status_code == 200 and r_act.json().get("active_model") == self.model_name,
            f"got {r_act.status_code} {r_act.text[:200]}",
        )

        # =====================================================================
        # 2. SWAGGER SCHEMA CLEANLINESS & 3 CHAT ENDPOINTS AUTO-PERSISTENCE
        # =====================================================================
        print("\n=== 2. CHAT ENDPOINTS AUTH, SCHEMA CLEANLINESS & AUTO-PERSISTENCE ===")
        r_oa = self.req("GET", "/openapi.json")
        if r_oa.status_code == 200:
            oa = r_oa.json()
            for ep in ("/app/v1/chat/completions", "/app/v1/chat/completions/upload", "/app/v1/chat/completions/code"):
                rb = oa["paths"][ep]["post"]["requestBody"]["content"]
                media = next(iter(rb.values()))
                ref = media["schema"].get("$ref")
                props = (
                    oa["components"]["schemas"][ref.split("/")[-1]]["properties"]
                    if ref
                    else media["schema"].get("properties", {})
                )
                self.check(
                    f"OpenAPI {ep} has no manual user_id/session_id inputs",
                    "user_id" not in props and "session_id" not in props and "conversation_id" in props,
                    f"props={list(props.keys())}",
                )

        # Unauthenticated blocked on all 3 chat endpoints -> 401
        self.check(
            "Unauth POST /chat/completions -> 401",
            self.req("POST", "/app/v1/chat/completions", json={"model": self.model_name, "messages": [{"role": "user", "content": "hi"}]}).status_code == 401,
        )
        self.check(
            "Unauth POST /chat/completions/upload -> 401",
            self.req("POST", "/app/v1/chat/completions/upload", data={"model": self.model_name, "prompt": "hi"}).status_code == 401,
        )
        self.check(
            "Unauth POST /chat/completions/code -> 401",
            self.req("POST", "/app/v1/chat/completions/code", data={"model": self.model_name, "prompt": "hi"}).status_code == 401,
        )

        # 2a. Alice 1st message -> auto-creates Default Project + Conversation + Messages + Usage
        r_c1 = self.req(
            "POST",
            "/app/v1/chat/completions",
            headers=alice["headers"],
            json={
                "model": self.model_name,
                "messages": [{"role": "user", "content": "Say hello in three words."}],
                "stream": False,
                "use_web": False,
                "use_rag": False,
                "max_tokens": 24,
                "temperature": 0.1,
            },
        )
        self.check(
            "Alice 1st POST /chat/completions -> 200",
            r_c1.status_code == 200,
            f"got {r_c1.status_code} {r_c1.text[:250]}",
        )
        d1 = r_c1.json()
        alice_def_proj = d1.get("project_id")
        alice_conv1 = d1.get("conversation_id")
        alice_asst1 = d1.get("assistant_message_id")
        self.check(
            "1st message auto-created project_id, conversation_id, user_message_id, assistant_message_id",
            bool(alice_def_proj and alice_conv1 and d1.get("user_message_id") and alice_asst1)
            and d1.get("user_id") == str(alice["id"])
            and d1.get("session_id") == alice_conv1,
            f"resp={d1}",
        )

        # 2b. Alice follow-up with same conversation_id -> reuses SAME project_id & conversation_id & chains parent_message_id
        r_c2 = self.req(
            "POST",
            "/app/v1/chat/completions",
            headers=alice["headers"],
            json={
                "model": self.model_name,
                "conversation_id": alice_conv1,
                "messages": [{"role": "user", "content": "Reply with OK only."}],
                "stream": False,
                "use_web": False,
                "use_rag": False,
                "max_tokens": 16,
                "temperature": 0.1,
            },
        )
        d2 = r_c2.json() if r_c2.status_code == 200 else {}
        self.check(
            "Follow-up reuses EXACT same project_id & conversation_id",
            r_c2.status_code == 200
            and d2.get("project_id") == alice_def_proj
            and d2.get("conversation_id") == alice_conv1,
            f"status={r_c2.status_code} d2={d2}",
        )

        # Verify parent_message_id chaining on branch
        r_br = self.req(
            "GET",
            f"/app/v1/messages/conversation/{alice_conv1}/branch",
            headers=alice["headers"],
        )
        br_msgs = r_br.json().get("messages", []) if r_br.status_code == 200 else []
        self.check(
            "Active branch has 4 chained messages (u1 -> a1 -> u2 -> a2)",
            len(br_msgs) == 4
            and br_msgs[1]["parent_message_id"] == br_msgs[0]["id"]
            and br_msgs[2]["parent_message_id"] == alice_asst1
            and br_msgs[3]["parent_message_id"] == br_msgs[2]["id"],
            f"count={len(br_msgs)}",
        )

        # 2c. IDOR & missing conversation checks
        r_idor = self.req(
            "POST",
            "/app/v1/chat/completions",
            headers=bob["headers"],
            json={
                "model": self.model_name,
                "conversation_id": alice_conv1,
                "messages": [{"role": "user", "content": "hijack"}],
                "stream": False,
                "use_web": False,
                "max_tokens": 8,
            },
        )
        self.check("Bob continuing Alice's conversation -> 403", r_idor.status_code == 403, f"got {r_idor.status_code}")

        r_miss = self.req(
            "POST",
            "/app/v1/chat/completions",
            headers=alice["headers"],
            json={
                "model": self.model_name,
                "conversation_id": str(uuid.uuid4()),
                "messages": [{"role": "user", "content": "ghost"}],
                "stream": False,
                "use_web": False,
                "max_tokens": 8,
            },
        )
        self.check("Non-existent conversation_id -> 404", r_miss.status_code == 404, f"got {r_miss.status_code}")

        # 2d. Bob creates his own conversation (for hierarchy + history RBAC tests)
        r_bob1 = self.req(
            "POST",
            "/app/v1/chat/completions",
            headers=bob["headers"],
            json={
                "model": self.model_name,
                "messages": [{"role": "user", "content": "Say Bob works in two words."}],
                "stream": False,
                "use_web": False,
                "use_rag": False,
                "max_tokens": 16,
                "temperature": 0.1,
            },
        )
        bob_d1 = r_bob1.json() if r_bob1.status_code == 200 else {}
        bob_proj = bob_d1.get("project_id")
        bob_conv = bob_d1.get("conversation_id")
        self.check(
            "Bob 1st POST /chat/completions -> 200 (separate Default Project & Conversation)",
            r_bob1.status_code == 200 and bool(bob_proj and bob_conv) and bob_proj != alice_def_proj,
            f"got {r_bob1.status_code} {bob_d1}",
        )

        # 2e. SSE Streaming on /chat/completions -> checks headers + [DONE] + SQL persistence
        r_strm = self.req(
            "POST",
            "/app/v1/chat/completions",
            headers=alice["headers"],
            json={
                "model": self.model_name,
                "conversation_id": alice_conv1,
                "messages": [{"role": "user", "content": "Count 1 2 3."}],
                "stream": True,
                "use_web": False,
                "use_rag": False,
                "max_tokens": 16,
                "temperature": 0.1,
            },
        )
        self.check(
            "SSE stream -> 200 with X-Project-ID, X-Conversation-ID, X-User-Message-ID & [DONE]",
            r_strm.status_code == 200
            and r_strm.headers.get("x-project-id") == alice_def_proj
            and r_strm.headers.get("x-conversation-id") == alice_conv1
            and bool(r_strm.headers.get("x-user-message-id"))
            and "[DONE]" in r_strm.text,
            f"status={r_strm.status_code} headers={dict(r_strm.headers)}",
        )
        r_br_after = self.req(
            "GET",
            f"/app/v1/messages/conversation/{alice_conv1}/branch",
            headers=alice["headers"],
        )
        self.check(
            "SSE stream persisted assistant turn in SQL (6 messages on branch)",
            r_br_after.status_code == 200 and len(r_br_after.json().get("messages", [])) == 6,
            f"count={len(r_br_after.json().get('messages', [])) if r_br_after.status_code == 200 else r_br_after.status_code}",
        )

        # 2f. POST /chat/completions/upload with small TXT file + continuation
        r_up1 = self.req(
            "POST",
            "/app/v1/chat/completions/upload",
            headers=alice["headers"],
            data={
                "model": self.model_name,
                "prompt": "What number is in this file? Answer briefly.",
                "use_web": "false",
                "max_tokens": "24",
                "temperature": "0.1",
            },
            files={"image": ("note.txt", io.BytesIO(b"The magic number is 42.\n"), "text/plain")},
        )
        du1 = r_up1.json() if r_up1.status_code == 200 else {}
        alice_up_conv = du1.get("conversation_id")
        self.check(
            "POST /chat/completions/upload -> 200 & reuses Alice's Default Project",
            r_up1.status_code == 200
            and du1.get("project_id") == alice_def_proj
            and bool(alice_up_conv and du1.get("user_message_id") and du1.get("assistant_message_id")),
            f"status={r_up1.status_code} {r_up1.text[:250]}",
        )
        r_up2 = self.req(
            "POST",
            "/app/v1/chat/completions/upload",
            headers=alice["headers"],
            data={
                "model": self.model_name,
                "prompt": "Repeat the number briefly.",
                "conversation_id": alice_up_conv,
                "use_web": "false",
                "max_tokens": "16",
            },
        )
        du2 = r_up2.json() if r_up2.status_code == 200 else {}
        self.check(
            "POST /chat/completions/upload follow-up keeps same project_id & conversation_id",
            r_up2.status_code == 200
            and du2.get("project_id") == alice_def_proj
            and du2.get("conversation_id") == alice_up_conv,
            f"status={r_up2.status_code}",
        )

        # 2g. POST /chat/completions/code with custom Project + .py upload + continuation
        r_cp = self.req(
            "POST",
            "/app/v1/projects/",
            headers=alice["headers"],
            json={
                "name": f"Code Workspace {suffix}",
                "custom_instructions": "Always respond in one short sentence.",
            },
        )
        assert r_cp.status_code == 201, f"Create project failed: {r_cp.text}"
        alice_code_proj = r_cp.json()["id"]

        r_cd1 = self.req(
            "POST",
            "/app/v1/chat/completions/code",
            headers=alice["headers"],
            data={
                "model": self.model_name,
                "prompt": "What does add(a, b) return?",
                "project_id": alice_code_proj,
                "use_web": "false",
                "max_tokens": "24",
                "temperature": "0.1",
            },
            files={"code_file": ("math_util.py", io.BytesIO(b"def add(a: int, b: int) -> int:\n    return a + b\n"), "text/x-python")},
        )
        dc1 = r_cd1.json() if r_cd1.status_code == 200 else {}
        alice_code_conv = dc1.get("conversation_id")
        self.check(
            "POST /chat/completions/code -> 200 & attaches custom project_id",
            r_cd1.status_code == 200
            and dc1.get("project_id") == alice_code_proj
            and bool(alice_code_conv and dc1.get("user_message_id") and dc1.get("assistant_message_id")),
            f"status={r_cd1.status_code} {r_cd1.text[:250]}",
        )
        r_cd2 = self.req(
            "POST",
            "/app/v1/chat/completions/code",
            headers=alice["headers"],
            data={
                "model": self.model_name,
                "prompt": "Give one example call.",
                "conversation_id": alice_code_conv,
                "use_web": "false",
                "max_tokens": "20",
            },
        )
        dc2 = r_cd2.json() if r_cd2.status_code == 200 else {}
        self.check(
            "POST /chat/completions/code follow-up keeps custom project_id & conversation_id",
            r_cd2.status_code == 200
            and dc2.get("project_id") == alice_code_proj
            and dc2.get("conversation_id") == alice_code_conv,
            f"status={r_cd2.status_code}",
        )

        # =====================================================================
        # 3. GET /app/v1/messages/ NESTED HIERARCHY & RBAC
        # =====================================================================
        print("\n=== 3. GET /app/v1/messages/ NESTED HIERARCHY & RBAC ===")
        self.check(
            "Unauth GET /app/v1/messages/ -> 401",
            self.req("GET", "/app/v1/messages/").status_code == 401,
        )

        r_h_alice = self.req("GET", "/app/v1/messages/", headers=alice["headers"])
        h_alice = r_h_alice.json() if r_h_alice.status_code == 200 else {}
        alice_uid_str = str(alice["id"])
        bob_uid_str = str(bob["id"])
        alice_conv1_map = h_alice.get(alice_uid_str, {}).get(alice_def_proj, {}).get(alice_conv1, {})
        sample_asst = alice_conv1_map.get(alice_asst1, {})
        self.check(
            "Normal user GET /messages/ sees ONLY own user_id -> project_id -> conv_id -> msg_id",
            r_h_alice.status_code == 200
            and list(h_alice.keys()) == [alice_uid_str]
            and alice_def_proj in h_alice[alice_uid_str]
            and alice_code_proj in h_alice[alice_uid_str]
            and alice_asst1 in alice_conv1_map,
            f"keys={list(h_alice.keys())}",
        )
        self.check(
            "Hierarchy message includes all columns + tool_calls + citations + usage_ledger",
            all(k in sample_asst for k in ("id", "role", "content", "model_used", "tool_calls", "citations", "usage_ledger"))
            and len(sample_asst.get("usage_ledger", [])) >= 1,
            f"sample_keys={list(sample_asst.keys())}",
        )

        for q in (f"user_id={bob['id']}", f"project_id={bob_proj}", f"conversation_id={bob_conv}"):
            r = self.req("GET", f"/app/v1/messages/?{q}", headers=alice["headers"])
            self.check(f"Normal user GET /messages/?{q.split('=')[0]}=bob -> 403", r.status_code == 403, f"got {r.status_code}")

        r_h_adm = self.req("GET", "/app/v1/messages/", headers=self.admin_headers)
        h_adm = r_h_adm.json() if r_h_adm.status_code == 200 else {}
        self.check(
            "Sole Admin GET /messages/ sees BOTH Alice and Bob",
            r_h_adm.status_code == 200 and alice_uid_str in h_adm and bob_uid_str in h_adm,
            f"users={list(h_adm.keys())}",
        )

        r_h_filt = self.req(
            "GET",
            f"/app/v1/messages/?user_id={alice['id']}&role=assistant",
            headers=self.admin_headers,
        )
        h_filt = r_h_filt.json() if r_h_filt.status_code == 200 else {}
        filt_roles = {
            m["role"]
            for p_map in h_filt.get(alice_uid_str, {}).values()
            for c_map in p_map.values()
            for m in c_map.values()
        }
        self.check(
            "Sole Admin GET /messages/?user_id=alice&role=assistant returns only assistant rows",
            r_h_filt.status_code == 200 and list(h_filt.keys()) == [alice_uid_str] and filt_roles == {"assistant"},
            f"roles={filt_roles}",
        )
        self.check(
            "GET /messages/?project_id=bad-uuid -> 400",
            self.req("GET", "/app/v1/messages/?project_id=not-a-uuid", headers=alice["headers"]).status_code == 400,
        )
        self.check(
            "GET /messages/?conversation_id=missing -> 404",
            self.req("GET", f"/app/v1/messages/?conversation_id={uuid.uuid4()}", headers=alice["headers"]).status_code == 404,
        )

        # =====================================================================
        # 4. VECTOR HISTORY VIEW & SEARCH RBAC (GET /history & /history/search)
        # =====================================================================
        print("\n=== 4. VECTOR HISTORY VIEW & SEARCH RBAC ===")
        self.check("Unauth GET /history -> 401", self.req("GET", "/app/v1/history").status_code == 401)
        self.check("Unauth GET /history/search -> 401", self.req("GET", "/app/v1/history/search?q=hello").status_code == 401)

        # Normal user (Alice)
        r_vh_a = self.req("GET", "/app/v1/history", headers=alice["headers"])
        self.check("Normal user GET /history -> 200 (own)", r_vh_a.status_code == 200, f"got {r_vh_a.status_code}")
        r_sh_a = self.req("GET", "/app/v1/history/search?q=hello&session_id=string", headers=alice["headers"])
        sh_a_data = r_sh_a.json() if r_sh_a.status_code == 200 else {}
        self.check(
            "Normal user GET /history/search -> 200 & strictly scoped to own user_id",
            r_sh_a.status_code == 200
            and sh_a_data.get("user_id") == alice_uid_str
            and sh_a_data.get("session_id") is None
            and all(str((h.get("metadata") or {}).get("user_id")) == alice_uid_str for h in sh_a_data.get("results", [])),
            f"status={r_sh_a.status_code} data={sh_a_data}",
        )
        self.check(
            "Normal user GET /history?user_id=bob -> 403",
            self.req("GET", f"/app/v1/history?user_id={bob['id']}", headers=alice["headers"]).status_code == 403,
        )
        self.check(
            "Normal user GET /history?user_id=admin -> 403",
            self.req("GET", f"/app/v1/history?user_id={admin_id}", headers=alice["headers"]).status_code == 403,
        )
        self.check(
            "Normal user GET /history?collection=web_cache -> 403",
            self.req("GET", "/app/v1/history?collection=web_cache", headers=alice["headers"]).status_code == 403,
        )
        self.check(
            "Normal user GET /history/search?q=hi&user_id=bob -> 403",
            self.req("GET", f"/app/v1/history/search?q=hi&user_id={bob['id']}", headers=alice["headers"]).status_code == 403,
        )
        self.check(
            "Normal user GET /history/search?q=hi&collection=web_cache -> 403",
            self.req("GET", "/app/v1/history/search?q=hi&collection=web_cache", headers=alice["headers"]).status_code == 403,
        )

        # Promoted + admin.history.view + referred_account_ids=[alice]
        self.check(
            "Promoted hist_viewer GET /history?user_id=alice (assigned) -> 200",
            self.req("GET", f"/app/v1/history?user_id={alice['id']}", headers=hist_viewer["headers"]).status_code == 200,
        )
        self.check(
            "Promoted hist_viewer GET /history/search?q=hello&user_id=alice (assigned) -> 200",
            self.req("GET", f"/app/v1/history/search?q=hello&user_id={alice['id']}", headers=hist_viewer["headers"]).status_code == 200,
        )
        self.check(
            "Promoted hist_viewer GET /history?user_id=bob (unassigned) -> 403",
            self.req("GET", f"/app/v1/history?user_id={bob['id']}", headers=hist_viewer["headers"]).status_code == 403,
        )
        self.check(
            "Promoted hist_viewer GET /history?user_id=admin (Sole Admin) -> 403",
            self.req("GET", f"/app/v1/history?user_id={admin_id}", headers=hist_viewer["headers"]).status_code == 403,
        )
        self.check(
            "Promoted hist_viewer GET /history?collection=web_cache -> 403",
            self.req("GET", "/app/v1/history?collection=web_cache", headers=hist_viewer["headers"]).status_code == 403,
        )
        self.check(
            "No-gatekeeper user GET /history?user_id=alice -> 403",
            self.req("GET", f"/app/v1/history?user_id={alice['id']}", headers=nogate["headers"]).status_code == 403,
        )

        # Sole Admin sees anyone/all + web_cache
        self.check(
            "Sole Admin GET /history (all) -> 200",
            self.req("GET", "/app/v1/history", headers=self.admin_headers).status_code == 200,
        )
        self.check(
            "Sole Admin GET /history?user_id=bob -> 200",
            self.req("GET", f"/app/v1/history?user_id={bob['id']}", headers=self.admin_headers).status_code == 200,
        )
        self.check(
            "Sole Admin GET /history/search?q=Bob&user_id=bob -> 200",
            self.req("GET", f"/app/v1/history/search?q=Bob&user_id={bob['id']}", headers=self.admin_headers).status_code == 200,
        )
        self.check(
            "Sole Admin GET /history/search?q=test&collection=web_cache -> 200",
            self.req("GET", "/app/v1/history/search?q=test&collection=web_cache", headers=self.admin_headers).status_code == 200,
        )

        # =====================================================================
        # 5. VECTOR HISTORY DELETE RBAC (DELETE /history & /history/{session_id})
        # =====================================================================
        print("\n=== 5. VECTOR HISTORY DELETE RBAC ===")
        self.check("Unauth DELETE /history -> 401", self.req("DELETE", "/app/v1/history").status_code == 401)
        self.check(f"Unauth DELETE /history/{{id}} -> 401", self.req("DELETE", f"/app/v1/history/{alice_conv1}").status_code == 401)

        # DELETE /history (ALL) -> Sole Admin ONLY
        self.check(
            "Normal user DELETE /history -> 403",
            self.req("DELETE", "/app/v1/history", headers=alice["headers"]).status_code == 403,
        )
        self.check(
            "Promoted user (even with admin.users.delete) DELETE /history -> 403",
            self.req("DELETE", "/app/v1/history", headers=prom_del["headers"]).status_code == 403,
        )

        # DELETE /history/{session_id} -> Normal user own only; Admin anyone
        self.check(
            "Alice DELETE /history/{bob_conv} -> 403",
            self.req("DELETE", f"/app/v1/history/{bob_conv}", headers=alice["headers"]).status_code == 403,
        )
        self.check(
            "Alice DELETE /history/{alice_conv1}?user_id=bob -> 403",
            self.req("DELETE", f"/app/v1/history/{alice_conv1}?user_id={bob['id']}", headers=alice["headers"]).status_code == 403,
        )

        r_del_own = self.req("DELETE", f"/app/v1/history/{alice_conv1}", headers=alice["headers"])
        self.check(
            "Alice DELETE own /history/{alice_conv1} -> 200 deleted",
            r_del_own.status_code == 200 and r_del_own.json().get("status") == "deleted",
            f"got {r_del_own.status_code} {r_del_own.text}",
        )
        r_del_own2 = self.req("DELETE", f"/app/v1/history/{alice_conv1}", headers=alice["headers"])
        self.check(
            "Alice repeat DELETE /history/{alice_conv1} -> already_deleted=True",
            r_del_own2.status_code == 200 and r_del_own2.json().get("already_deleted") is True,
            f"got {r_del_own2.status_code} {r_del_own2.text}",
        )

        # Sole Admin deletes Bob's single session WITHOUT passing user_id (auto-resolved!)
        r_adm_del1 = self.req("DELETE", f"/app/v1/history/{bob_conv}", headers=self.admin_headers)
        self.check(
            "Sole Admin DELETE /history/{bob_conv} (auto-resolved owner) -> 200 deleted",
            r_adm_del1.status_code == 200
            and r_adm_del1.json().get("status") == "deleted"
            and r_adm_del1.json().get("user_id") == bob_uid_str,
            f"got {r_adm_del1.status_code} {r_adm_del1.text}",
        )

        # Sole Admin wipes ALL remaining history for Alice via DELETE /history?user_id=alice
        r_adm_all = self.req(
            "DELETE",
            f"/app/v1/history?user_id={alice['id']}&hard_delete=true",
            headers=self.admin_headers,
        )
        self.check(
            "Sole Admin DELETE /history?user_id=alice&hard_delete=true -> 200 deleted",
            r_adm_all.status_code == 200 and r_adm_all.json().get("status") == "deleted",
            f"got {r_adm_all.status_code} {r_adm_all.text}",
        )

        print(f"\n=== SUMMARY: {self.passed} PASSED, {self.failed} FAILED ===")
        return 0 if self.failed == 0 else 1

    def teardown(self) -> None:
        print("\n=== TEARDOWN ===")
        for uid in self.created_user_ids:
            try:
                self.req("DELETE", f"/app/v1/history?user_id={uid}&hard_delete=true", headers=self.admin_headers)
            except Exception:
                pass
            try:
                self.req("DELETE", f"/app/v1/users/{uid}?hard_delete=true", headers=self.admin_headers)
            except Exception:
                pass
        print(f"  Cleaned up {len(self.created_user_ids)} temporary test users.")


def main() -> int:
    parser = argparse.ArgumentParser(description="Live integration tests for LLM chat persistence & RBAC")
    parser.add_argument("--base-url", default=BASE_URL)
    parser.add_argument("--admin-token", default=ADMIN_TOKEN)
    parser.add_argument("--model", default=MODEL_NAME)
    args = parser.parse_args()

    tester = LiveLlmRbacPersistenceTester(args.base_url, args.admin_token, args.model)
    try:
        return tester.run_all()
    finally:
        tester.teardown()
        tester.close()


if __name__ == "__main__":
    sys.exit(main())
