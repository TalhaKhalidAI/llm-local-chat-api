#!/usr/bin/env python3
"""
Standalone Live Integration Test Suite for:
  - Conversations (`/app/v1/conversations`)
  - Messages & Branching (`/app/v1/messages`)
  - Message Tool Calls (`/app/v1/tool-calls`)
  - Message Citations (`/app/v1/citations`)
  - Usage Ledger (`/app/v1/usage`)

Covers:
  1. Unauthenticated access blocked (401) across all 5 routers
  2. Production Pydantic v2 validation (422/400/404) & strict PUT partial update semantics
  3. Normal user (`permissions={}`) full CRUD on own data + soft/hard delete + restore + branching
  4. Cross-user isolation (`bob`, `prom_only`, `prom_no_gate` -> 403)
  5. Promoted user (`admin.users.promote` + `admin.users.view/update/delete/restore`) -> allowed on normal users, blocked on Sole Admin
  6. Sole Admin (`permissions={}`) -> full access to ANY user's records & global analytics

Usage:
  uv run tests/test_chat_crud_and_rbac.py
  # or from tests/: uv run test_chat_crud_and_rbac.py
"""

import argparse
import sys
import time
from typing import Any, Dict, List
import httpx

BASE_URL = "http://localhost:8000"
ADMIN_TOKEN = (
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9."
    "eyJzdWIiOiJhZG1pbiIsInVzZXJfaWQiOjEsImVtYWlsIjoiYWRtaW5AZXhhbXBsZS5jb20iLCJyb2xlIjoiYWRtaW4iLCJleHAiOjE3OTU4NDY4OTksImlhdCI6MTc5NTc5OTQ5OSwianRpIjoiNDgyM2M2MGUtYmI3Ny00ZmUyLTg5N2YtZWQ2NmE3YTg0ZmYwIiwidHlwZSI6ImFjY2VzcyJ9."
    "okahHW7DPhV4brsS-5mm2rhjCMYC81lSfAjGC4VD4lw"
)


class LiveChatCrudTester:
    def __init__(self, base_url: str, admin_token: str):
        self.base_url = base_url.rstrip("/")
        self.admin_headers = {"Authorization": f"Bearer {admin_token}"}
        self.client = httpx.Client(base_url=self.base_url, timeout=15.0)
        self.created_user_ids: List[int] = []
        self.created_project_ids: List[str] = []
        self.created_conv_ids: List[str] = []
        self.created_usage_ids: List[int] = []
        self.passed = 0
        self.failed = 0

    def close(self) -> None:
        self.client.close()

    def req(self, method: str, path: str, **kwargs: Any) -> httpx.Response:
        """Send HTTP request; if the live 100/min Redis rate-limit bucket trips (429), wait for reset and retry once."""
        resp = self.client.request(method, path, **kwargs)
        if resp.status_code == 429:
            retry_after = int(resp.headers.get("Retry-After", "0") or 0)
            wait_s = max(1, min(retry_after + 1, 65)) if retry_after > 0 else max(1, 61 - (int(time.time()) % 60))
            print(f"  [RATE-LIMIT 429] 100/min bucket reached on {method} {path}; waiting {wait_s}s for next window...")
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

        r_up = self.client.post(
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

        r_in = self.client.post(
            "/app/v1/users/login",
            json={"username": username, "password": password},
        )
        assert r_in.status_code == 200, f"Login failed for {username}: {r_in.status_code} {r_in.text}"
        return {
            "id": user_id,
            "username": username,
            "headers": {"Authorization": f"Bearer {r_in.json()['access_token']}"},
        }

    def run(self) -> int:
        suffix = str(int(time.time()))[-6:]
        zero_uuid = "00000000-0000-0000-0000-000000000000"

        try:
            print("\n=== 0. SERVER HEALTH & USER SETUP ===")
            r_health = self.client.get("/health")
            self.check("GET /health -> 200", r_health.status_code == 200, r_health.text)

            r_me = self.client.get("/app/v1/users/me", headers=self.admin_headers)
            assert r_me.status_code == 200, f"Admin token invalid: {r_me.status_code} {r_me.text}"
            self.check("Sole Admin authenticated", r_me.json().get("user_role") == "admin")

            alice = self.signup_and_login("chat_alice", suffix)
            bob = self.signup_and_login("chat_bob", suffix)
            prom_only = self.signup_and_login("chat_ponly", suffix)
            prom_nogate = self.signup_and_login("chat_pnogate", suffix)
            prom_full = self.signup_and_login("chat_pfull", suffix)
            print(
                f"  Created users: alice={alice['id']}, bob={bob['id']}, "
                f"prom_only={prom_only['id']}, prom_nogate={prom_nogate['id']}, prom_full={prom_full['id']}"
            )

            # Configure 3 promoted-user variants
            self.client.post(
                "/app/v1/admin/set_permissions_bulk",
                json={
                    "all_user_permissions": [
                        {"user_id": prom_only["id"], "permissions": {"admin.users.promote": True}},
                        {
                            "user_id": prom_nogate["id"],
                            "permissions": {
                                "admin.users.view": True,
                                "admin.users.update": True,
                                "admin.users.delete": True,
                            },
                        },
                        {
                            "user_id": prom_full["id"],
                            "permissions": {
                                "admin.users.promote": True,
                                "admin.users.view": True,
                                "admin.users.update": True,
                                "admin.users.delete": True,
                                "admin.users.restore": True,
                            },
                        },
                    ]
                },
                headers=self.admin_headers,
            )

            # =================================================================
            print("\n=== 1. UNAUTHENTICATED ACCESS BLOCKED (401) ===")
            # =================================================================
            for label, method, path, body in [
                ("POST /conversations/", "POST", "/app/v1/conversations/", {"default_model": "llama"}),
                ("GET /conversations/", "GET", "/app/v1/conversations/", None),
                ("PUT /conversations/{id}", "PUT", f"/app/v1/conversations/{zero_uuid}", {"title": "X"}),
                ("DELETE /conversations/{id}", "DELETE", f"/app/v1/conversations/{zero_uuid}", None),
                ("POST /messages/", "POST", "/app/v1/messages/", {}),
                ("GET /messages/{id}", "GET", f"/app/v1/messages/{zero_uuid}", None),
                ("POST /tool-calls/", "POST", "/app/v1/tool-calls/", {}),
                ("GET /tool-calls/{id}", "GET", f"/app/v1/tool-calls/{zero_uuid}", None),
                ("POST /citations/", "POST", "/app/v1/citations/", {}),
                ("GET /citations/{id}", "GET", f"/app/v1/citations/{zero_uuid}", None),
                ("GET /usage/", "GET", "/app/v1/usage/", None),
                ("GET /usage/summary", "GET", "/app/v1/usage/summary", None),
            ]:
                resp = self.client.request(method, path, json=body)
                if resp.status_code == 404 and path == "/app/v1/conversations/":
                    print(
                        f"\n  [HINT] {path} returned 404 — restart your FastAPI server on {self.base_url} "
                        "to load the newly added routers!"
                    )
                    return 1
                self.check(f"Unauthenticated {label} -> 401", resp.status_code == 401, f"{resp.status_code} {resp.text}")

            # =================================================================
            print("\n=== 2. CONVERSATIONS FULL CRUD, PUT PARTIAL & VALIDATION ===")
            # =================================================================
            # Validation checks
            self.check(
                "POST blank title -> 422",
                self.client.post("/app/v1/conversations/", json={"title": "   ", "default_model": "llama"}, headers=alice["headers"]).status_code == 422,
            )
            self.check(
                "POST control char in title -> 422",
                self.client.post("/app/v1/conversations/", json={"title": "Bad\nTitle", "default_model": "llama"}, headers=alice["headers"]).status_code == 422,
            )
            self.check(
                "POST extra unknown field -> 422",
                self.client.post("/app/v1/conversations/", json={"title": "Ok", "default_model": "llama", "is_deleted": True}, headers=alice["headers"]).status_code == 422,
            )
            self.check(
                "GET malformed conversation UUID -> 400",
                self.client.get("/app/v1/conversations/not-a-uuid", headers=alice["headers"]).status_code == 400,
            )

            # Create a project for Alice so we can test moving conversations in/out
            r_proj = self.client.post("/app/v1/projects/", json={"name": f"ChatProj_{suffix}"}, headers=alice["headers"])
            assert r_proj.status_code == 201, r_proj.text
            proj_id = r_proj.json()["id"]
            self.created_project_ids.append(proj_id)

            r_c1 = self.client.post(
                "/app/v1/conversations/",
                json={
                    "title": "RAG Deep Dive",
                    "default_model": "Meta-Llama-3.1-8B-Instruct-Q4_K_M.gguf",
                    "project_id": proj_id,
                    "summary": "Initial summary",
                },
                headers=alice["headers"],
            )
            self.check("Alice creates conversation inside project -> 201", r_c1.status_code == 201, f"{r_c1.status_code} {r_c1.text}")
            c1 = r_c1.json()
            self.created_conv_ids.append(c1["id"])

            r_c2 = self.client.post(
                "/app/v1/conversations/",
                json={"title": "Standalone Chat", "default_model": "llama-3.1-8b"},
                headers=alice["headers"],
            )
            self.check("Alice creates standalone conversation -> 201", r_c2.status_code == 201, r_c2.text)
            c2 = r_c2.json()
            self.created_conv_ids.append(c2["id"])

            # Sole Admin private conversation (to verify promoted user cannot tamper with Sole Admin!)
            r_adm_c = self.client.post(
                "/app/v1/conversations/",
                json={"title": "Admin Secret Chat", "default_model": "llama-3.1-8b"},
                headers=self.admin_headers,
            )
            assert r_adm_c.status_code == 201, r_adm_c.text
            adm_c = r_adm_c.json()
            self.created_conv_ids.append(adm_c["id"])

            # PUT partial update validation & exact preservation of omitted fields
            self.check(
                "PUT conversation empty {} -> 422",
                self.client.put(f"/app/v1/conversations/{c1['id']}", json={}, headers=alice["headers"]).status_code == 422,
            )
            self.check(
                "PUT conversation {'title': null} -> 422",
                self.client.put(f"/app/v1/conversations/{c1['id']}", json={"title": None}, headers=alice["headers"]).status_code == 422,
            )
            r_put_c1 = self.client.put(
                f"/app/v1/conversations/{c1['id']}",
                json={"is_pinned": True},
                headers=alice["headers"],
            )
            self.check(
                "PUT partial (is_pinned only) ignores omitted title/summary/project_id",
                r_put_c1.status_code == 200
                and r_put_c1.json()["is_pinned"] is True
                and r_put_c1.json()["title"] == "RAG Deep Dive"
                and r_put_c1.json()["summary"] == "Initial summary"
                and r_put_c1.json()["project_id"] == proj_id,
                f"{r_put_c1.status_code} {r_put_c1.text}",
            )
            r_put_c2 = self.client.put(
                f"/app/v1/conversations/{c1['id']}",
                json={"summary": None, "project_id": None},
                headers=alice["headers"],
            )
            self.check(
                "PUT partial clears nullable summary & project_id while keeping title & is_pinned",
                r_put_c2.status_code == 200
                and r_put_c2.json()["summary"] is None
                and r_put_c2.json()["project_id"] is None
                and r_put_c2.json()["title"] == "RAG Deep Dive"
                and r_put_c2.json()["is_pinned"] is True,
                f"{r_put_c2.status_code} {r_put_c2.text}",
            )

            # Sidebar ordering (pinned first) + search
            r_list = self.client.get("/app/v1/conversations/", headers=alice["headers"])
            self.check(
                "Sidebar lists pinned conversation first",
                r_list.status_code == 200 and r_list.json()["conversations"][0]["id"] == c1["id"],
                r_list.text,
            )
            r_srch = self.client.get("/app/v1/conversations/", params={"search": "standalone"}, headers=alice["headers"])
            self.check("Search conversations -> total=1", r_srch.status_code == 200 and r_srch.json()["total"] == 1, r_srch.text)

            # Soft delete -> already_deleted -> Trash -> Restore
            r_sd = self.client.delete(f"/app/v1/conversations/{c2['id']}", headers=alice["headers"])
            self.check("Alice soft-deletes c2 -> deleted", r_sd.status_code == 200 and r_sd.json()["already_deleted"] is False, r_sd.text)
            r_sd2 = self.client.delete(f"/app/v1/conversations/{c2['id']}", headers=alice["headers"])
            self.check("Alice repeat soft-delete c2 -> already_deleted=True", r_sd2.status_code == 200 and r_sd2.json()["already_deleted"] is True, r_sd2.text)
            self.check(
                "Trash list shows soft-deleted c2",
                self.client.get("/app/v1/conversations/deleted/list", headers=alice["headers"]).json()["total"] == 1,
            )
            self.check(
                "Alice restores c2 -> 200",
                self.client.post(f"/app/v1/conversations/{c2['id']}/restore", headers=alice["headers"]).status_code == 200,
            )

            # =================================================================
            print("\n=== 3. MESSAGES FULL CRUD, PUT PARTIAL, BRANCHING & FEEDBACK ===")
            # =================================================================
            self.check(
                "POST blank message with status=completed -> 422",
                self.client.post("/app/v1/messages/", json={"conversation_id": c1["id"], "role": "user", "content": "   "}, headers=alice["headers"]).status_code == 422,
            )
            self.check(
                "POST invalid role -> 422",
                self.client.post("/app/v1/messages/", json={"conversation_id": c1["id"], "role": "hacker", "content": "hi"}, headers=alice["headers"]).status_code == 422,
            )

            r_m1 = self.client.post(
                "/app/v1/messages/",
                json={"conversation_id": c1["id"], "role": "user", "content": "Explain Hybrid RAG"},
                headers=alice["headers"],
            )
            self.check("Alice creates user message m1 -> 201", r_m1.status_code == 201, r_m1.text)
            m1 = r_m1.json()

            r_m2 = self.client.post(
                "/app/v1/messages/",
                json={
                    "conversation_id": c1["id"],
                    "parent_message_id": m1["id"],
                    "role": "assistant",
                    "content": "",
                    "status": "streaming",
                    "model_used": "llama-3.1-8b",
                    "prompt_tokens": 90,
                },
                headers=alice["headers"],
            )
            self.check("Alice creates streaming assistant message m2 (empty content allowed) -> 201", r_m2.status_code == 201, r_m2.text)
            m2 = r_m2.json()

            # PUT partial update on message
            self.check(
                "PUT message empty {} -> 422",
                self.client.put(f"/app/v1/messages/{m2['id']}", json={}, headers=alice["headers"]).status_code == 422,
            )
            self.check(
                "PUT message invalid feedback=99 -> 422",
                self.client.put(f"/app/v1/messages/{m2['id']}", json={"user_feedback": 99}, headers=alice["headers"]).status_code == 422,
            )
            r_m2_u = self.client.put(
                f"/app/v1/messages/{m2['id']}",
                json={"content": "Hybrid RAG combines BM25 + dense vectors [1].", "status": "completed", "completion_tokens": 35, "latency_ms": 210},
                headers=alice["headers"],
            )
            self.check(
                "PUT partial on m2 preserves model_used & prompt_tokens",
                r_m2_u.status_code == 200
                and r_m2_u.json()["model_used"] == "llama-3.1-8b"
                and r_m2_u.json()["prompt_tokens"] == 90
                and r_m2_u.json()["completion_tokens"] == 35
                and r_m2_u.json()["status"] == "completed",
                f"{r_m2_u.status_code} {r_m2_u.text}",
            )

            # Feedback + Edit Branch + Siblings + Active Branch
            r_fb = self.client.put(f"/app/v1/messages/{m2['id']}/feedback", json={"user_feedback": 1}, headers=alice["headers"])
            self.check("PUT message feedback=1 -> 200", r_fb.status_code == 200 and r_fb.json()["user_feedback"] == 1, r_fb.text)

            r_edit = self.client.post(f"/app/v1/messages/{m1['id']}/edit-branch", json={"content": "Explain Hybrid RAG in 1 sentence"}, headers=alice["headers"])
            self.check("POST edit-branch creates sibling -> 201", r_edit.status_code == 201, r_edit.text)
            m1_v2 = r_edit.json()

            r_sibs = self.client.get(f"/app/v1/messages/{m1['id']}/siblings", headers=alice["headers"])
            self.check("GET siblings returns 2 versions", r_sibs.status_code == 200 and r_sibs.json()["total"] == 2, r_sibs.text)

            r_branch = self.client.get(
                f"/app/v1/messages/conversation/{c1['id']}/branch",
                params={"leaf_message_id": m2["id"]},
                headers=alice["headers"],
            )
            self.check(
                "GET active branch returns [m1, m2]",
                r_branch.status_code == 200 and [m["id"] for m in r_branch.json()["messages"]] == [m1["id"], m2["id"]],
                r_branch.text,
            )

            # Message soft-delete -> already_deleted -> restore
            self.check(
                "Alice soft-deletes m1_v2 -> deleted",
                self.client.delete(f"/app/v1/messages/{m1_v2['id']}", headers=alice["headers"]).json()["already_deleted"] is False,
            )
            self.check(
                "Alice repeat soft-delete m1_v2 -> already_deleted=True",
                self.client.delete(f"/app/v1/messages/{m1_v2['id']}", headers=alice["headers"]).json()["already_deleted"] is True,
            )
            self.check(
                "Alice restores m1_v2 -> 200",
                self.client.post(f"/app/v1/messages/{m1_v2['id']}/restore", headers=alice["headers"]).status_code == 200,
            )

            # =================================================================
            print("\n=== 4. MESSAGE TOOL CALLS FULL CRUD, PUT PARTIAL & VALIDATION ===")
            # =================================================================
            self.check(
                "POST invalid tool_name with spaces -> 422",
                self.client.post("/app/v1/tool-calls/", json={"message_id": m2["id"], "step_index": 1, "tool_name": "bad tool!"}, headers=alice["headers"]).status_code == 422,
            )
            self.check(
                "POST step_index=0 -> 422",
                self.client.post("/app/v1/tool-calls/", json={"message_id": m2["id"], "step_index": 0, "tool_name": "web_search"}, headers=alice["headers"]).status_code == 422,
            )

            r_tc = self.client.post(
                "/app/v1/tool-calls/",
                json={
                    "message_id": m2["id"],
                    "step_index": 1,
                    "tool_name": "web_search",
                    "arguments": {"query": "Hybrid RAG"},
                    "observation": "Found 3 sources",
                    "status": "success",
                    "duration_ms": 115.4,
                },
                headers=alice["headers"],
            )
            self.check("Alice creates tool call -> 201", r_tc.status_code == 201, f"{r_tc.status_code} {r_tc.text}")
            tc = r_tc.json()

            self.check(
                "PUT tool-call empty {} -> 422",
                self.client.put(f"/app/v1/tool-calls/{tc['id']}", json={}, headers=alice["headers"]).status_code == 422,
            )
            r_tcu = self.client.put(
                f"/app/v1/tool-calls/{tc['id']}",
                json={"observation": "Refined 3 verified sources"},
                headers=alice["headers"],
            )
            self.check(
                "PUT partial tool-call preserves tool_name, arguments & duration_ms",
                r_tcu.status_code == 200
                and r_tcu.json()["tool_name"] == "web_search"
                and r_tcu.json()["arguments"] == {"query": "Hybrid RAG"}
                and r_tcu.json()["duration_ms"] == 115.4
                and r_tcu.json()["observation"] == "Refined 3 verified sources",
                f"{r_tcu.status_code} {r_tcu.text}",
            )
            self.check(
                "GET tool-calls by message -> total=1",
                self.client.get(f"/app/v1/tool-calls/message/{m2['id']}", headers=alice["headers"]).json()["total"] == 1,
            )
            self.check(
                "GET tool-calls by conversation (filtered) -> total=1",
                self.client.get(
                    f"/app/v1/tool-calls/conversation/{c1['id']}",
                    params={"tool_name": "web_search", "status": "success"},
                    headers=alice["headers"],
                ).json()["total"] == 1,
            )

            # =================================================================
            print("\n=== 5. MESSAGE CITATIONS FULL CRUD, PUT PARTIAL & VALIDATION ===")
            # =================================================================
            self.check(
                "POST web citation without http(s):// -> 422",
                self.client.post(
                    "/app/v1/citations/",
                    json={"message_id": m2["id"], "citation_index": 1, "source_type": "web", "title": "Bad", "url_or_path": "ftp://invalid"},
                    headers=alice["headers"],
                ).status_code == 422,
            )
            r_cit = self.client.post(
                "/app/v1/citations/",
                json={
                    "message_id": m2["id"],
                    "citation_index": 1,
                    "source_type": "web",
                    "title": "RAG Paper",
                    "url_or_path": "https://arxiv.org/abs/2005.11401",
                    "snippet": "Original snippet",
                },
                headers=alice["headers"],
            )
            self.check("Alice creates web citation -> 201", r_cit.status_code == 201, f"{r_cit.status_code} {r_cit.text}")
            cit = r_cit.json()

            self.check(
                "PUT citation empty {} -> 422",
                self.client.put(f"/app/v1/citations/{cit['id']}", json={}, headers=alice["headers"]).status_code == 422,
            )
            r_citu = self.client.put(
                f"/app/v1/citations/{cit['id']}",
                json={"title": "Lewis et al. RAG Paper"},
                headers=alice["headers"],
            )
            self.check(
                "PUT partial citation preserves url_or_path & snippet",
                r_citu.status_code == 200
                and r_citu.json()["title"] == "Lewis et al. RAG Paper"
                and r_citu.json()["url_or_path"] == "https://arxiv.org/abs/2005.11401"
                and r_citu.json()["snippet"] == "Original snippet",
                f"{r_citu.status_code} {r_citu.text}",
            )
            r_citu2 = self.client.put(
                f"/app/v1/citations/{cit['id']}",
                json={"snippet": None},
                headers=alice["headers"],
            )
            self.check(
                "PUT partial clears snippet=null while keeping title",
                r_citu2.status_code == 200 and r_citu2.json()["snippet"] is None and r_citu2.json()["title"] == "Lewis et al. RAG Paper",
                r_citu2.text,
            )
            self.check(
                "GET message/{m2} hydrates tool_calls (1) & citations (1)",
                len(self.client.get(f"/app/v1/messages/{m2['id']}", headers=alice["headers"]).json()["tool_calls"]) == 1
                and len(self.client.get(f"/app/v1/messages/{m2['id']}", headers=alice["headers"]).json()["citations"]) == 1,
            )

            # =================================================================
            print("\n=== 6. USAGE LEDGER CRUD & ANALYTICS ===")
            # =================================================================
            r_u1 = self.client.post(
                "/app/v1/usage/",
                json={
                    "model": "llama-3.1-8b",
                    "prompt_tokens": 120,
                    "completion_tokens": 55,
                    "request_id": f"req_{suffix}_1",
                    "conversation_id": c1["id"],
                    "message_id": m2["id"],
                },
                headers=alice["headers"],
            )
            self.check(
                "Alice records usage ledger entry (auto total_tokens=175) -> 201",
                r_u1.status_code == 201 and r_u1.json()["total_tokens"] == 175,
                f"{r_u1.status_code} {r_u1.text}",
            )
            u1 = r_u1.json()
            self.created_usage_ids.append(u1["id"])

            self.check(
                "Alice GET /usage/summary -> total_tokens=175",
                self.client.get("/app/v1/usage/summary", headers=alice["headers"]).json()["total_tokens"] == 175,
            )
            self.check(
                "Alice GET /usage/conversation/{c1}/summary -> total_tokens=175",
                self.client.get(f"/app/v1/usage/conversation/{c1['id']}/summary", headers=alice["headers"]).json()["total_tokens"] == 175,
            )

            # =================================================================
            print("\n=== 6B. MISSING / WRONG PARENT INTEGRITY CHECKS (CLEAN 404) ===")
            # =================================================================
            r_miss_proj = self.req(
                "POST",
                "/app/v1/conversations/",
                json={"title": "Bad Proj", "default_model": "llama", "project_id": zero_uuid},
                headers=alice["headers"],
            )
            self.check(
                "POST conversation with non-existent project_id -> 404",
                r_miss_proj.status_code == 404,
                f"{r_miss_proj.status_code} {r_miss_proj.text}",
            )

            r_put_miss_proj = self.req(
                "PUT",
                f"/app/v1/conversations/{c1['id']}",
                json={"project_id": zero_uuid},
                headers=alice["headers"],
            )
            self.check(
                "PUT conversation with non-existent project_id -> 404",
                r_put_miss_proj.status_code == 404,
                f"{r_put_miss_proj.status_code} {r_put_miss_proj.text}",
            )

            r_miss_conv = self.req(
                "POST",
                "/app/v1/messages/",
                json={"conversation_id": zero_uuid, "role": "user", "content": "Hi"},
                headers=alice["headers"],
            )
            self.check(
                "POST message in non-existent conversation -> 404",
                r_miss_conv.status_code == 404,
                f"{r_miss_conv.status_code} {r_miss_conv.text}",
            )

            r_miss_parent = self.req(
                "POST",
                "/app/v1/messages/",
                json={"conversation_id": c1["id"], "parent_message_id": zero_uuid, "role": "user", "content": "Hi"},
                headers=alice["headers"],
            )
            self.check(
                "POST message with non-existent parent_message_id -> 404",
                r_miss_parent.status_code == 404,
                f"{r_miss_parent.status_code} {r_miss_parent.text}",
            )

            # Parent message from DIFFERENT conversation (c1's m1 inside c2) -> 404!
            r_cross_parent = self.req(
                "POST",
                "/app/v1/messages/",
                json={"conversation_id": c2["id"], "parent_message_id": m1["id"], "role": "user", "content": "Cross"},
                headers=alice["headers"],
            )
            self.check(
                "POST message with parent_message_id from another conversation -> 404",
                r_cross_parent.status_code == 404,
                f"{r_cross_parent.status_code} {r_cross_parent.text}",
            )

            r_miss_tc = self.req(
                "POST",
                "/app/v1/tool-calls/",
                json={"message_id": zero_uuid, "step_index": 1, "tool_name": "web_search"},
                headers=alice["headers"],
            )
            self.check(
                "POST tool-call on non-existent message -> 404",
                r_miss_tc.status_code == 404,
                f"{r_miss_tc.status_code} {r_miss_tc.text}",
            )

            r_miss_cit = self.req(
                "POST",
                "/app/v1/citations/",
                json={"message_id": zero_uuid, "citation_index": 1, "source_type": "web", "title": "X", "url_or_path": "https://a.b"},
                headers=alice["headers"],
            )
            self.check(
                "POST citation on non-existent message -> 404",
                r_miss_cit.status_code == 404,
                f"{r_miss_cit.status_code} {r_miss_cit.text}",
            )

            r_miss_uc = self.req(
                "POST",
                "/app/v1/usage/",
                json={"model": "llama", "prompt_tokens": 1, "completion_tokens": 1, "request_id": f"r_mc_{suffix}", "conversation_id": zero_uuid},
                headers=alice["headers"],
            )
            self.check(
                "POST usage with non-existent conversation_id -> 404",
                r_miss_uc.status_code == 404,
                f"{r_miss_uc.status_code} {r_miss_uc.text}",
            )

            r_miss_um = self.req(
                "POST",
                "/app/v1/usage/",
                json={"model": "llama", "prompt_tokens": 1, "completion_tokens": 1, "request_id": f"r_mm_{suffix}", "message_id": zero_uuid},
                headers=alice["headers"],
            )
            self.check(
                "POST usage with non-existent message_id -> 404",
                r_miss_um.status_code == 404,
                f"{r_miss_um.status_code} {r_miss_um.text}",
            )

            # =================================================================
            print("\n=== 7. RBAC MATRIX: BOB / PROM_ONLY / PROM_NOGATE / PROM_FULL / SOLE ADMIN ===")
            # =================================================================
            # Bob (normal), prom_only (ONLY promote, no action perms), prom_nogate (action perms, NO promote) -> ALL 403!
            for actor_label, actor_hdrs in [
                ("Bob (normal)", bob["headers"]),
                ("prom_only (ONLY admin.users.promote)", prom_only["headers"]),
                ("prom_nogate (perms WITHOUT promote)", prom_nogate["headers"]),
            ]:
                for check_label, method, path, body, params in [
                    ("GET Alice's conversation (403)", "GET", f"/app/v1/conversations/{c1['id']}", None, None),
                    ("PUT Alice's conversation (403)", "PUT", f"/app/v1/conversations/{c1['id']}", {"title": "Hack"}, None),
                    ("PUT Alice's message (403)", "PUT", f"/app/v1/messages/{m2['id']}", {"content": "Hack"}, None),
                    ("PUT Alice's tool-call (403)", "PUT", f"/app/v1/tool-calls/{tc['id']}", {"observation": "Hack"}, None),
                    ("PUT Alice's citation (403)", "PUT", f"/app/v1/citations/{cit['id']}", {"title": "Hack"}, None),
                    ("GET global usage summary (403)", "GET", "/app/v1/usage/summary", None, {"all_users": "true"}),
                ]:
                    resp = self.req(method, path, json=body, params=params, headers=actor_hdrs)
                    self.check(
                        f"{actor_label} blocked {check_label}",
                        resp.status_code == 403,
                        f"{resp.status_code} {resp.text}",
                    )

            # prom_full (admin.users.promote + view/update/delete/restore) -> ALLOWED on Alice's resources!
            for check_label, method, path, body, params in [
                ("prom_full GET Alice's conversation -> 200", "GET", f"/app/v1/conversations/{c1['id']}", None, None),
                ("prom_full PUT partial Alice's conversation -> 200", "PUT", f"/app/v1/conversations/{c1['id']}", {"title": "Updated by PromFull"}, None),
                ("prom_full PUT partial Alice's message -> 200", "PUT", f"/app/v1/messages/{m2['id']}", {"content": "Updated by PromFull"}, None),
                ("prom_full PUT partial Alice's tool-call -> 200", "PUT", f"/app/v1/tool-calls/{tc['id']}", {"status": "error"}, None),
                ("prom_full PUT partial Alice's citation -> 200", "PUT", f"/app/v1/citations/{cit['id']}", {"snippet": "Edited by PromFull"}, None),
                ("prom_full GET global usage summary -> 200", "GET", "/app/v1/usage/summary", None, {"all_users": "true"}),
            ]:
                resp = self.req(method, path, json=body, params=params, headers=prom_full["headers"])
                self.check(check_label, resp.status_code == 200, f"{resp.status_code} {resp.text}")

            r_pf_del = self.req("DELETE", f"/app/v1/conversations/{c2['id']}", headers=prom_full["headers"])
            r_pf_res = self.req("POST", f"/app/v1/conversations/{c2['id']}/restore", headers=prom_full["headers"])
            self.check(
                "prom_full soft-delete & restore Alice's c2 -> 200",
                r_pf_del.status_code == 200 and r_pf_res.status_code == 200,
                f"del={r_pf_del.status_code} res={r_pf_res.status_code}",
            )

            # prom_full STILL BLOCKED from modifying or deleting Sole Admin's own conversation!
            r_pf_adm1 = self.req("PUT", f"/app/v1/conversations/{adm_c['id']}", json={"title": "Touch Admin"}, headers=prom_full["headers"])
            self.check("prom_full blocked PUT Sole Admin's conversation (403)", r_pf_adm1.status_code == 403, f"{r_pf_adm1.status_code} {r_pf_adm1.text}")
            r_pf_adm2 = self.req("DELETE", f"/app/v1/conversations/{adm_c['id']}", headers=prom_full["headers"])
            self.check("prom_full blocked DELETE Sole Admin's conversation (403)", r_pf_adm2.status_code == 403, f"{r_pf_adm2.status_code} {r_pf_adm2.text}")

            # Sole Admin (permissions={}) has unrestricted access to ALL users' resources!
            for check_label, method, path, body, params in [
                ("Sole Admin PUT Alice's conversation -> 200", "PUT", f"/app/v1/conversations/{c1['id']}", {"title": "Admin Final"}, None),
                ("Sole Admin PUT Alice's message -> 200", "PUT", f"/app/v1/messages/{m2['id']}", {"content": "Admin Final Msg"}, None),
                ("Sole Admin DELETE Alice's tool-call -> 200", "DELETE", f"/app/v1/tool-calls/{tc['id']}", None, None),
                ("Sole Admin DELETE Alice's citation -> 200", "DELETE", f"/app/v1/citations/{cit['id']}", None, None),
                ("Sole Admin DELETE Alice's usage entry -> 200", "DELETE", f"/app/v1/usage/{u1['id']}", None, None),
                ("Sole Admin hard-delete Alice's conversation -> 200", "DELETE", f"/app/v1/conversations/{c1['id']}", None, {"hard_delete": "true"}),
            ]:
                resp = self.req(method, path, json=body, params=params, headers=self.admin_headers)
                self.check(check_label, resp.status_code == 200, f"{resp.status_code} {resp.text}")

        finally:
            print("\n=== 8. CLEANUP TEMPORARY DATA & USERS ===")
            for uid_entry in self.created_usage_ids:
                try:
                    self.req("DELETE", f"/app/v1/usage/{uid_entry}", headers=self.admin_headers)
                except Exception:
                    pass
            for cid in self.created_conv_ids:
                try:
                    self.req(
                        "DELETE",
                        f"/app/v1/conversations/{cid}",
                        params={"hard_delete": "true"},
                        headers=self.admin_headers,
                    )
                except Exception:
                    pass
            for pid in self.created_project_ids:
                try:
                    self.req(
                        "DELETE",
                        f"/app/v1/projects/{pid}",
                        params={"hard_delete": "true"},
                        headers=self.admin_headers,
                    )
                except Exception:
                    pass
            for uid in self.created_user_ids:
                try:
                    self.req(
                        "DELETE",
                        f"/app/v1/users/{uid}",
                        params={"hard_delete": "true"},
                        headers=self.admin_headers,
                    )
                except Exception as exc:
                    print(f"  [WARN] Cleanup failed for user {uid}: {exc}")
            print(f"  Cleaned up {len(self.created_user_ids)} temporary test users & all test records.")
            self.close()

        print(f"\nSUMMARY: {self.passed} passed, {self.failed} failed")
        return 0 if self.failed == 0 else 1


def main() -> int:
    parser = argparse.ArgumentParser(description="Live Conversations/Messages/Tools/Citations/Usage Test Suite")
    parser.add_argument("--base-url", default=BASE_URL)
    parser.add_argument("--admin-token", default=ADMIN_TOKEN)
    args = parser.parse_args()

    if not args.admin_token:
        print("ERROR: Set ADMIN_TOKEN at top of script or pass --admin-token.", file=sys.stderr)
        return 2

    return LiveChatCrudTester(base_url=args.base_url, admin_token=args.admin_token).run()


if __name__ == "__main__":
    raise SystemExit(main())
