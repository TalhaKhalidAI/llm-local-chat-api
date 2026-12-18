#!/usr/bin/env python3
"""
Standalone Live Integration Test Suite for Project Workspaces CRUD & RBAC:
  1. Unauthenticated requests rejected (401) across all 7 endpoints
  2. Production validation (name, custom_instructions, extra fields, UUID, 409 duplicates, empty PUT)
  3. Fresh Normal Users (permissions={}) — full own CRUD + PUT partial updates + soft/hard delete + restore
  4. Strict Cross-User Isolation (Normal User, Promoted User, and Referred Manager cannot touch others' projects)
  5. Sole Admin (permissions={}) — creates, lists, searches, partially updates, soft/hard deletes & restores ANY user's projects

Usage:
  uv run tests/test_projects_crud_rbac.py
  # or from tests/: uv run test_projects_crud_rbac.py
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


class LiveProjectsTester:
    def __init__(self, base_url: str, admin_token: str):
        self.base_url = base_url.rstrip("/")
        self.admin_headers = {"Authorization": f"Bearer {admin_token}"}
        self.client = httpx.Client(base_url=self.base_url, timeout=15.0)
        self.created_user_ids: List[int] = []
        self.created_project_ids: List[str] = []
        self.passed = 0
        self.failed = 0

    def close(self) -> None:
        self.client.close()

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
            admin_id = r_me.json()["id"]
            self.check("Sole Admin authenticated", r_me.json().get("user_role") == "admin")

            alice = self.signup_and_login("proj_alice", suffix)
            bob = self.signup_and_login("proj_bob", suffix)
            promoted = self.signup_and_login("proj_prom", suffix)
            ref_mgr = self.signup_and_login("proj_refmgr", suffix)
            print(
                f"  Created users: alice={alice['id']}, bob={bob['id']}, "
                f"promoted={promoted['id']}, ref_mgr={ref_mgr['id']}"
            )

            # Give `promoted` ALL admin permissions + promote; give `ref_mgr` refer permission for Alice
            self.client.post(
                "/app/v1/admin/set_permissions",
                json={
                    "user_id": promoted["id"],
                    "permissions": {
                        "admin.users.promote": True,
                        "admin.users.view": True,
                        "admin.users.update": True,
                        "admin.users.delete": True,
                        "admin.permissions.manage": True,
                    },
                },
                headers=self.admin_headers,
            )
            self.client.post(
                "/app/v1/admin/set_permissions",
                json={
                    "user_id": ref_mgr["id"],
                    "permissions": {"refer.other_account.update": True},
                    "referred_account_ids": [alice["id"]],
                },
                headers=self.admin_headers,
            )

            # =================================================================
            print("\n=== 1. RULE 1: UNAUTHENTICATED USERS BLOCKED (401) ===")
            # =================================================================
            for label, method, path, body in [
                ("POST /projects/", "POST", "/app/v1/projects/", {"name": "Anon"}),
                ("GET /projects/", "GET", "/app/v1/projects/", None),
                ("GET /projects/deleted/list", "GET", "/app/v1/projects/deleted/list", None),
                ("GET /projects/{id}", "GET", f"/app/v1/projects/{zero_uuid}", None),
                ("PUT /projects/{id}", "PUT", f"/app/v1/projects/{zero_uuid}", {"name": "Anon"}),
                ("DELETE /projects/{id}", "DELETE", f"/app/v1/projects/{zero_uuid}", None),
                ("POST /projects/{id}/restore", "POST", f"/app/v1/projects/{zero_uuid}/restore", None),
            ]:
                resp = self.client.request(method, path, json=body)
                self.check(f"Unauthenticated {label} -> 401", resp.status_code == 401, f"{resp.status_code} {resp.text}")

            # =================================================================
            print("\n=== 2. RULE 4: PRODUCTION-GRADE VALIDATION ===")
            # =================================================================
            for label, payload in [
                ("whitespace-only name", {"name": "   "}),
                ("empty name", {"name": ""}),
                ("newline/control char in name", {"name": "Line1\nLine2"}),
                ("name > 120 chars", {"name": "A" * 121}),
                ("custom_instructions > 8000 chars", {"name": "Valid", "custom_instructions": "X" * 8001}),
                ("null byte in custom_instructions", {"name": "Valid", "custom_instructions": "abc\x00def"}),
                ("unknown extra field rejected", {"name": "Valid", "is_deleted": True}),
                ("invalid user_id <= 0", {"name": "Valid", "user_id": 0}),
            ]:
                r = self.client.post("/app/v1/projects/", json=payload, headers=alice["headers"])
                self.check(f"POST invalid payload ({label}) -> 422", r.status_code == 422, f"{r.status_code} {r.text}")

            r_bad_uuid = self.client.get("/app/v1/projects/not-a-valid-uuid", headers=alice["headers"])
            self.check("GET malformed UUID -> 400", r_bad_uuid.status_code == 400, f"{r_bad_uuid.status_code} {r_bad_uuid.text}")

            r_miss_uuid = self.client.get(f"/app/v1/projects/{zero_uuid}", headers=alice["headers"])
            self.check("GET non-existent UUID -> 404", r_miss_uuid.status_code == 404, f"{r_miss_uuid.status_code} {r_miss_uuid.text}")

            # =================================================================
            print("\n=== 3. RULE 2: NORMAL USER FULL CRUD & PUT PARTIAL UPDATE (NO PERMS NEEDED) ===")
            # =================================================================
            r_a1 = self.client.post(
                "/app/v1/projects/",
                json={"name": "  VeriFlow AI  ", "custom_instructions": "Reply concisely in FastAPI."},
                headers=alice["headers"],
            )
            self.check("Alice (permissions={}) POST /projects/ -> 201", r_a1.status_code == 201, f"{r_a1.status_code} {r_a1.text}")
            if r_a1.status_code == 404:
                print(
                    "\n  [HINT] /app/v1/projects/ returned 404 — restart your FastAPI server on "
                    f"{self.base_url} so it loads the new Projects router!"
                )
                return 1
            assert r_a1.status_code == 201, f"Unexpected create failure: {r_a1.status_code} {r_a1.text}"
            p_a1 = r_a1.json()
            self.created_project_ids.append(p_a1["id"])
            self.check(
                "Name trimmed & owner is Alice",
                p_a1["name"] == "VeriFlow AI"
                and p_a1["user_id"] == alice["id"]
                and p_a1["custom_instructions"] == "Reply concisely in FastAPI."
                and p_a1["conversation_count"] == 0,
                str(p_a1),
            )

            # Duplicate name (case-insensitive) for same user -> 409 Conflict
            r_dup = self.client.post("/app/v1/projects/", json={"name": "veriflow ai"}, headers=alice["headers"])
            self.check("Duplicate active project name (case-insensitive) -> 409", r_dup.status_code == 409, f"{r_dup.status_code} {r_dup.text}")

            # Second project for Alice (blank custom_instructions normalized to None)
            r_a2 = self.client.post(
                "/app/v1/projects/",
                json={"name": "Notes Workspace", "custom_instructions": "   "},
                headers=alice["headers"],
            )
            self.check(
                "Alice creates 2nd project (blank instructions -> None) -> 201",
                r_a2.status_code == 201 and r_a2.json()["custom_instructions"] is None,
                f"{r_a2.status_code} {r_a2.text}",
            )
            p_a2 = r_a2.json()
            self.created_project_ids.append(p_a2["id"])

            # List + search + pagination
            r_list = self.client.get("/app/v1/projects/", headers=alice["headers"])
            self.check("Alice GET /projects/ -> total=2", r_list.status_code == 200 and r_list.json()["total"] == 2, r_list.text)

            r_search = self.client.get("/app/v1/projects/", params={"search": "veriflow"}, headers=alice["headers"])
            self.check("Alice search='veriflow' -> total=1", r_search.status_code == 200 and r_search.json()["total"] == 1, r_search.text)

            # PUT Partial Update validation edge cases
            self.check(
                "PUT empty body {} -> 422",
                self.client.put(f"/app/v1/projects/{p_a1['id']}", json={}, headers=alice["headers"]).status_code == 422,
            )
            self.check(
                "PUT {'name': null} -> 422",
                self.client.put(f"/app/v1/projects/{p_a1['id']}", json={"name": None}, headers=alice["headers"]).status_code == 422,
            )
            self.check(
                "PUT extra unknown field -> 422",
                self.client.put(f"/app/v1/projects/{p_a1['id']}", json={"name": "Ok", "user_id": bob["id"]}, headers=alice["headers"]).status_code == 422,
            )
            self.check(
                "PUT rename to existing sibling name -> 409",
                self.client.put(f"/app/v1/projects/{p_a1['id']}", json={"name": "notes workspace"}, headers=alice["headers"]).status_code == 409,
            )

            # PUT partial update: ONLY name -> preserves custom_instructions!
            r_put1 = self.client.put(
                f"/app/v1/projects/{p_a1['id']}",
                json={"name": "VeriFlow Core"},
                headers=alice["headers"],
            )
            self.check(
                "PUT partial (name only) preserves custom_instructions",
                r_put1.status_code == 200
                and r_put1.json()["name"] == "VeriFlow Core"
                and r_put1.json()["custom_instructions"] == "Reply concisely in FastAPI.",
                f"{r_put1.status_code} {r_put1.text}",
            )

            # PUT partial update: ONLY custom_instructions -> preserves name!
            r_put2 = self.client.put(
                f"/app/v1/projects/{p_a1['id']}",
                json={"custom_instructions": "Use strict typing."},
                headers=alice["headers"],
            )
            self.check(
                "PUT partial (custom_instructions only) preserves name",
                r_put2.status_code == 200
                and r_put2.json()["name"] == "VeriFlow Core"
                and r_put2.json()["custom_instructions"] == "Use strict typing.",
                f"{r_put2.status_code} {r_put2.text}",
            )

            # PUT partial update: clear custom_instructions via null -> preserves name!
            r_put3 = self.client.put(
                f"/app/v1/projects/{p_a1['id']}",
                json={"custom_instructions": None},
                headers=alice["headers"],
            )
            self.check(
                "PUT partial (custom_instructions=null) clears instructions & preserves name",
                r_put3.status_code == 200
                and r_put3.json()["name"] == "VeriFlow Core"
                and r_put3.json()["custom_instructions"] is None,
                f"{r_put3.status_code} {r_put3.text}",
            )

            # Soft delete -> already_deleted repeat -> Trash -> Restore conflict check -> Restore -> Hard delete
            r_sd1 = self.client.delete(f"/app/v1/projects/{p_a2['id']}", headers=alice["headers"])
            self.check(
                "Alice soft-delete own project -> deleted (already_deleted=False)",
                r_sd1.status_code == 200 and r_sd1.json()["status"] == "deleted" and r_sd1.json()["already_deleted"] is False,
                f"{r_sd1.status_code} {r_sd1.text}",
            )
            r_sd2 = self.client.delete(f"/app/v1/projects/{p_a2['id']}", headers=alice["headers"])
            self.check(
                "Alice repeat soft-delete -> already_deleted=True",
                r_sd2.status_code == 200 and r_sd2.json()["status"] == "already_deleted" and r_sd2.json()["already_deleted"] is True,
                f"{r_sd2.status_code} {r_sd2.text}",
            )
            self.check(
                "Soft-deleted project hidden from GET /{id} (404)",
                self.client.get(f"/app/v1/projects/{p_a2['id']}", headers=alice["headers"]).status_code == 404,
            )
            r_trash = self.client.get("/app/v1/projects/deleted/list", headers=alice["headers"])
            self.check("Alice Trash list shows 1 soft-deleted project", r_trash.status_code == 200 and r_trash.json()["total"] == 1, r_trash.text)

            r_rest = self.client.post(f"/app/v1/projects/{p_a2['id']}/restore", headers=alice["headers"])
            self.check("Alice restores soft-deleted project -> 200", r_rest.status_code == 200 and r_rest.json()["is_deleted"] is False, r_rest.text)

            r_hd = self.client.delete(f"/app/v1/projects/{p_a2['id']}", params={"hard_delete": "true"}, headers=alice["headers"])
            self.check("Alice hard-deletes own project -> 200 mode=hard", r_hd.status_code == 200 and r_hd.json()["delete_mode"] == "hard", r_hd.text)
            self.check(
                "Hard-deleted project returns 404 on restore",
                self.client.post(f"/app/v1/projects/{p_a2['id']}/restore", headers=alice["headers"]).status_code == 404,
            )

            # =================================================================
            print("\n=== 4. CROSS-USER RBAC ISOLATION (NORMAL, PROMOTED & REFERRED USERS) ===")
            # =================================================================
            # Bob CAN reuse "VeriFlow Core" (name uniqueness is per user!)
            r_b1 = self.client.post("/app/v1/projects/", json={"name": "VeriFlow Core"}, headers=bob["headers"])
            self.check("Bob can create project with same name as Alice -> 201", r_b1.status_code == 201, f"{r_b1.status_code} {r_b1.text}")
            p_b1 = r_b1.json()
            self.created_project_ids.append(p_b1["id"])

            # Test Bob (normal), Promoted User (all admin perms!), AND Referred Manager against Alice's project
            for actor_name, actor_headers in [
                ("Bob (normal)", bob["headers"]),
                ("Promoted User (non-sole-admin)", promoted["headers"]),
                ("Referred Account Manager", ref_mgr["headers"]),
            ]:
                self.check(
                    f"{actor_name} cannot create project for Alice -> 403",
                    self.client.post("/app/v1/projects/", json={"name": "Injected", "user_id": alice["id"]}, headers=actor_headers).status_code == 403,
                )
                self.check(
                    f"{actor_name} cannot list all_users=true -> 403",
                    self.client.get("/app/v1/projects/", params={"all_users": "true"}, headers=actor_headers).status_code == 403,
                )
                self.check(
                    f"{actor_name} cannot list Alice's projects (user_id=alice) -> 403",
                    self.client.get("/app/v1/projects/", params={"user_id": alice["id"]}, headers=actor_headers).status_code == 403,
                )
                self.check(
                    f"{actor_name} cannot GET Alice's project -> 403",
                    self.client.get(f"/app/v1/projects/{p_a1['id']}", headers=actor_headers).status_code == 403,
                )
                self.check(
                    f"{actor_name} cannot PUT Alice's project -> 403",
                    self.client.put(f"/app/v1/projects/{p_a1['id']}", json={"name": "Hacked"}, headers=actor_headers).status_code == 403,
                )
                self.check(
                    f"{actor_name} cannot DELETE Alice's project -> 403",
                    self.client.delete(f"/app/v1/projects/{p_a1['id']}", headers=actor_headers).status_code == 403,
                )

            # Promoted User & Referred Manager CAN still manage their OWN projects!
            r_p_own = self.client.post("/app/v1/projects/", json={"name": "Promoted Own"}, headers=promoted["headers"])
            self.check("Promoted User creates own project -> 201", r_p_own.status_code == 201, r_p_own.text)
            if r_p_own.status_code == 201:
                self.created_project_ids.append(r_p_own.json()["id"])

            # =================================================================
            print("\n=== 5. RULE 3: SOLE ADMIN MANAGES ANY USER'S PROJECTS (NO PERMS NEEDED) ===")
            # =================================================================
            # Admin creates project for non-existent user -> 404
            self.check(
                "Sole Admin creating project for non-existent user_id -> 404",
                self.client.post("/app/v1/projects/", json={"name": "Ghost", "user_id": 999999}, headers=self.admin_headers).status_code == 404,
            )

            # Admin creates project for Bob
            r_adm_b = self.client.post(
                "/app/v1/projects/",
                json={"name": "Admin Assigned Project", "user_id": bob["id"], "custom_instructions": "Admin rules"},
                headers=self.admin_headers,
            )
            self.check(
                "Sole Admin creates project for Bob -> 201 owner=bob",
                r_adm_b.status_code == 201 and r_adm_b.json()["user_id"] == bob["id"],
                f"{r_adm_b.status_code} {r_adm_b.text}",
            )
            p_adm_b = r_adm_b.json()
            self.created_project_ids.append(p_adm_b["id"])

            # Admin lists all users' projects & filters by specific user_id
            r_adm_all = self.client.get("/app/v1/projects/", params={"all_users": "true"}, headers=self.admin_headers)
            self.check(
                "Sole Admin GET /projects/?all_users=true -> sees all users' projects",
                r_adm_all.status_code == 200 and r_adm_all.json()["total"] >= 4,
                f"{r_adm_all.status_code} {r_adm_all.text}",
            )
            r_adm_bob = self.client.get("/app/v1/projects/", params={"user_id": bob["id"]}, headers=self.admin_headers)
            self.check(
                "Sole Admin GET /projects/?user_id=bob -> total=2",
                r_adm_bob.status_code == 200 and r_adm_bob.json()["total"] == 2,
                f"{r_adm_bob.status_code} {r_adm_bob.text}",
            )

            # Admin gets & partially updates Alice's project
            self.check(
                "Sole Admin GET Alice's project -> 200",
                self.client.get(f"/app/v1/projects/{p_a1['id']}", headers=self.admin_headers).status_code == 200,
            )
            r_adm_put = self.client.put(
                f"/app/v1/projects/{p_a1['id']}",
                json={"custom_instructions": "Updated by Sole Admin"},
                headers=self.admin_headers,
            )
            self.check(
                "Sole Admin PUT partial update on Alice's project preserves name",
                r_adm_put.status_code == 200
                and r_adm_put.json()["name"] == "VeriFlow Core"
                and r_adm_put.json()["custom_instructions"] == "Updated by Sole Admin",
                f"{r_adm_put.status_code} {r_adm_put.text}",
            )

            # Admin soft-deletes, views deleted list across all users, restores, then hard-deletes Bob's project
            r_adm_sd = self.client.delete(f"/app/v1/projects/{p_adm_b['id']}", headers=self.admin_headers)
            self.check("Sole Admin soft-deletes Bob's project -> 200", r_adm_sd.status_code == 200 and r_adm_sd.json()["status"] == "deleted", r_adm_sd.text)

            r_adm_trash = self.client.get("/app/v1/projects/deleted/list", params={"all_users": "true"}, headers=self.admin_headers)
            self.check("Sole Admin views deleted projects across all users -> >=1", r_adm_trash.status_code == 200 and r_adm_trash.json()["total"] >= 1, r_adm_trash.text)

            r_adm_rest = self.client.post(f"/app/v1/projects/{p_adm_b['id']}/restore", headers=self.admin_headers)
            self.check("Sole Admin restores Bob's project -> 200", r_adm_rest.status_code == 200 and r_adm_rest.json()["is_deleted"] is False, r_adm_rest.text)

            r_adm_hd = self.client.delete(f"/app/v1/projects/{p_adm_b['id']}", params={"hard_delete": "true"}, headers=self.admin_headers)
            self.check("Sole Admin hard-deletes Bob's project -> 200", r_adm_hd.status_code == 200 and r_adm_hd.json()["delete_mode"] == "hard", r_adm_hd.text)
            self.check(
                "Hard-deleted Bob project -> 404",
                self.client.get(f"/app/v1/projects/{p_adm_b['id']}", headers=self.admin_headers).status_code == 404,
            )

        finally:
            print("\n=== 6. CLEANUP TEMPORARY PROJECTS & USERS ===")
            for pid in self.created_project_ids:
                try:
                    self.client.delete(
                        f"/app/v1/projects/{pid}",
                        params={"hard_delete": "true"},
                        headers=self.admin_headers,
                    )
                except Exception:
                    pass
            for uid in self.created_user_ids:
                try:
                    self.client.delete(
                        f"/app/v1/users/{uid}",
                        params={"hard_delete": "true"},
                        headers=self.admin_headers,
                    )
                except Exception as exc:
                    print(f"  [WARN] Cleanup failed for user {uid}: {exc}")
            print(f"  Cleaned up {len(self.created_user_ids)} temporary test users & their projects.")
            self.close()

        print(f"\nSUMMARY: {self.passed} passed, {self.failed} failed")
        return 0 if self.failed == 0 else 1


def main() -> int:
    parser = argparse.ArgumentParser(description="Live Projects CRUD & RBAC Test Suite")
    parser.add_argument("--base-url", default=BASE_URL)
    parser.add_argument("--admin-token", default=ADMIN_TOKEN)
    args = parser.parse_args()

    if not args.admin_token:
        print("ERROR: Set ADMIN_TOKEN at top of script or pass --admin-token.", file=sys.stderr)
        return 2

    return LiveProjectsTester(base_url=args.base_url, admin_token=args.admin_token).run()


if __name__ == "__main__":
    raise SystemExit(main())
