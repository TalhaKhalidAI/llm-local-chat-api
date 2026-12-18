#!/usr/bin/env python3
"""
Live Integration Test Suite for:
  1. Single-Admin Invariant & Sole Admin Protection
  2. Sole Admin Full Bypass (without needing any permissions)
  3. Multi-User `admin.users.promote` Gatekeeper + Specific `admin.*` Permissions
  4. Temp Token Sole-Admin-Only Restriction
  5. Referred Account Delegation (`refer.other_account.update` + `referred_account_ids`)
  6. History Delete & Idempotent Already-Deleted Guard

Usage:
  .venv/bin/python tests/test_rbac_and_chat_db.py
"""

import argparse
import sys
import time
from typing import Any, Dict, List, Optional
import httpx

BASE_URL = "http://localhost:8000"
ADMIN_TOKEN = (
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9."
    "eyJzdWIiOiJhZG1pbiIsInVzZXJfaWQiOjEsImVtYWlsIjoiYWRtaW5AZXhhbXBsZS5jb20iLCJyb2xlIjoiYWRtaW4iLCJleHAiOjE3OTU4NDY4OTksImlhdCI6MTc5NTc5OTQ5OSwianRpIjoiNDgyM2M2MGUtYmI3Ny00ZmUyLTg5N2YtZWQ2NmE3YTg0ZmYwIiwidHlwZSI6ImFjY2VzcyJ9."
    "okahHW7DPhV4brsS-5mm2rhjCMYC81lSfAjGC4VD4lw"
)


class LiveRBACTester:
    def __init__(self, base_url: str, admin_token: str):
        self.base_url = base_url.rstrip("/")
        self.admin_headers = {"Authorization": f"Bearer {admin_token}"}
        self.client = httpx.Client(base_url=self.base_url, timeout=15.0)
        self.created_user_ids: List[int] = []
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
        token = r_in.json()["access_token"]
        return {
            "id": user_id,
            "username": username,
            "email": email,
            "password": password,
            "headers": {"Authorization": f"Bearer {token}"},
        }

    def run(self) -> int:
        suffix = str(int(time.time()))[-6:]
        orig_admin_full_name: Optional[str] = None
        admin_id: int = 1

        try:
            # 0. Sanity: check server health & admin identity
            print("\n=== 0. SERVER HEALTH & SETUP ===")
            r_health = self.client.get("/health")
            self.check("GET /health -> 200", r_health.status_code == 200, r_health.text)

            r_me = self.client.get("/app/v1/users/me", headers=self.admin_headers)
            assert r_me.status_code == 200, f"Admin token invalid: {r_me.status_code} {r_me.text}"
            admin_data = r_me.json()
            admin_id = admin_data["id"]
            orig_admin_full_name = admin_data.get("full_name")
            self.check(
                "Admin token authenticated as admin",
                admin_data.get("user_role") == "admin",
                str(admin_data),
            )

            # Create 5 isolated test users
            user_a = self.signup_and_login("rbac_prom_a", suffix)
            user_b = self.signup_and_login("rbac_prom_b", suffix)
            user_c = self.signup_and_login("rbac_ref_mgr", suffix)
            user_d = self.signup_and_login("rbac_ref_tgt", suffix)
            user_e = self.signup_and_login("rbac_out", suffix)
            print(
                f"  Created test users: A={user_a['id']}, B={user_b['id']}, "
                f"C={user_c['id']}, D={user_d['id']}, E={user_e['id']}"
            )

            # =================================================================
            print("\n=== 1. SINGLE-ADMIN INVARIANT & SOLE ADMIN PROTECTION ===")
            # =================================================================
            r = self.client.put(
                f"/app/v1/users/{user_a['id']}",
                json={"user_role": "admin"},
                headers=self.admin_headers,
            )
            self.check("Cannot promote 2nd user to admin (403)", r.status_code == 403, f"{r.status_code} {r.text}")

            r = self.client.put(
                f"/app/v1/users/{admin_id}",
                json={"user_role": "user"},
                headers=self.admin_headers,
            )
            self.check("Cannot demote sole admin (403)", r.status_code == 403, f"{r.status_code} {r.text}")

            r = self.client.post(f"/app/v1/users/{admin_id}/deactivate", headers=self.admin_headers)
            self.check("Cannot deactivate sole admin (403)", r.status_code == 403, f"{r.status_code} {r.text}")

            r = self.client.delete(f"/app/v1/users/{admin_id}", headers=self.admin_headers)
            self.check("Cannot delete sole admin (403)", r.status_code == 403, f"{r.status_code} {r.text}")

            r = self.client.put(
                f"/app/v1/users/{admin_id}",
                json={"full_name": f"Sole Admin Check {suffix}"},
                headers=self.admin_headers,
            )
            self.check("Sole admin can update own profile (200)", r.status_code == 200, f"{r.status_code} {r.text}")
            if orig_admin_full_name is not None:
                self.client.put(
                    f"/app/v1/users/{admin_id}",
                    json={"full_name": orig_admin_full_name},
                    headers=self.admin_headers,
                )

            # =================================================================
            print("\n=== 2. SOLE ADMIN WITHOUT PERMISSIONS CAN DO EVERYTHING ===")
            # =================================================================
            r_all_u = self.client.get("/app/v1/users/", headers=self.admin_headers)
            self.check("Sole admin GET /users/ -> 200", r_all_u.status_code == 200, r_all_u.text)

            r_cat = self.client.get("/app/v1/admin/get_all_permissions", headers=self.admin_headers)
            self.check("Sole admin GET /admin/get_all_permissions -> 200", r_cat.status_code == 200, r_cat.text)
            cat_values = {p["value"] for p in r_cat.json().get("permissions", [])}
            self.check(
                "Duplicate/removed perms absent & admin.temp_token.issue absent",
                "admin.temp_token.issue" not in cat_values
                and "admin.access" not in cat_values
                and "user.view.any" not in cat_values
                and "refer.other_account.update" in cat_values
                and "admin.users.promote" in cat_values,
                str(sorted(cat_values)),
            )

            r_slt = self.client.post(
                f"/app/v1/admin/account/temp_token/{user_e['id']}",
                headers=self.admin_headers,
            )
            self.check(
                "Sole admin POST /admin/account/temp_token/{id} -> 200",
                r_slt.status_code == 200 and bool(r_slt.json().get("temp_token")),
                f"{r_slt.status_code} {r_slt.text}",
            )

            r_ks = self.client.post("/reset-kill-switch", headers=self.admin_headers)
            self.check("Sole admin POST /reset-kill-switch -> 200", r_ks.status_code == 200, r_ks.text)

            # =================================================================
            print("\n=== 3. MULTI-USER NORMAL SIGNUP -> ALL PERMS -> `admin.users.promote` GATEKEEPER ===")
            # =================================================================
            # 3.0: Freshly signed-up normal user (User A, permissions={}) right after signup+login
            self.check(
                "Fresh normal User A (permissions={}) GET /users/me -> 200",
                self.client.get("/app/v1/users/me", headers=user_a["headers"]).status_code == 200,
            )
            self.check(
                "Fresh normal User A (permissions={}) GET /users/{self} -> 200",
                self.client.get(f"/app/v1/users/{user_a['id']}", headers=user_a["headers"]).status_code == 200,
            )
            self.check(
                "Fresh normal User A (permissions={}) PUT /users/{self} -> 200",
                self.client.put(
                    f"/app/v1/users/{user_a['id']}",
                    json={"full_name": "Fresh Normal User A"},
                    headers=user_a["headers"],
                ).status_code == 200,
            )
            for label, method, path, body in [
                ("GET /users/", "GET", "/app/v1/users/", None),
                ("GET /users/{E}", "GET", f"/app/v1/users/{user_e['id']}", None),
                ("PUT /users/{E}", "PUT", f"/app/v1/users/{user_e['id']}", {"full_name": "NoPerm"}),
                ("DELETE /users/{E}", "DELETE", f"/app/v1/users/{user_e['id']}", None),
                ("GET /admin/get_all_permissions", "GET", "/app/v1/admin/get_all_permissions", None),
                ("POST /admin/set_permissions", "POST", "/app/v1/admin/set_permissions", {"user_id": user_e["id"], "permissions": {"user.view.self": True}}),
                ("POST /admin/account/temp_token/{E}", "POST", f"/app/v1/admin/account/temp_token/{user_e['id']}", None),
                ("POST /reset-kill-switch", "POST", "/reset-kill-switch", None),
            ]:
                resp = self.client.request(method, path, json=body, headers=user_a["headers"])
                self.check(
                    f"Fresh normal User A (permissions={{}}) {label} -> 403",
                    resp.status_code == 403,
                    f"{resp.status_code} {resp.text}",
                )

            # 3A: Give User A EVERY user.* + EVERY admin.* action perm WITHOUT admin.users.promote -> ALL MUST STILL FAIL!
            all_non_promote_perms = {
                "user.view.self": True,
                "user.update.self": True,
                "user.update.email": True,
                "user.update.password": True,
                "user.delete.self": True,
                "user.history.view": True,
                "user.history.delete": True,
                "admin.users.view": True,
                "admin.users.update": True,
                "admin.users.enable": True,
                "admin.users.disable": True,
                "admin.users.delete": True,
                "admin.users.restore": True,
                "admin.anyuser.password.update": True,
                "admin.permissions.view": True,
                "admin.permissions.manage": True,
                "admin.system.kill_switch": True,
            }
            r = self.client.post(
                "/app/v1/admin/set_permissions",
                json={"user_id": user_a["id"], "permissions": all_non_promote_perms},
                headers=self.admin_headers,
            )
            self.check("Admin assigns ALL perms EXCEPT admin.users.promote to User A -> 200", r.status_code == 200, r.text)

            for label, method, path, body in [
                ("GET /users/", "GET", "/app/v1/users/", None),
                ("GET /users/deleted/list", "GET", "/app/v1/users/deleted/list", None),
                ("GET /users/{E}", "GET", f"/app/v1/users/{user_e['id']}", None),
                ("PUT /users/{E}", "PUT", f"/app/v1/users/{user_e['id']}", {"full_name": "Blocked"}),
                ("POST /users/{E}/deactivate", "POST", f"/app/v1/users/{user_e['id']}/deactivate", None),
                ("POST /users/{E}/activate", "POST", f"/app/v1/users/{user_e['id']}/activate", None),
                ("POST /users/{E}/reset-password", "POST", f"/app/v1/users/{user_e['id']}/reset-password", {"new_password": "NewPass@123"}),
                ("DELETE /users/{E}", "DELETE", f"/app/v1/users/{user_e['id']}", None),
                ("GET /admin/get_all_permissions", "GET", "/app/v1/admin/get_all_permissions", None),
                ("POST /admin/set_permissions", "POST", "/app/v1/admin/set_permissions", {"user_id": user_e["id"], "permissions": {"user.view.self": True}}),
                ("POST /admin/account/temp_token/{E}", "POST", f"/app/v1/admin/account/temp_token/{user_e['id']}", None),
                ("POST /reset-kill-switch", "POST", "/reset-kill-switch", None),
            ]:
                resp = self.client.request(method, path, json=body, headers=user_a["headers"])
                self.check(
                    f"User A (ALL perms, NO promote) {label} -> 403",
                    resp.status_code == 403,
                    f"{resp.status_code} {resp.text}",
                )

            # 3A-toggle: Now flip ONLY `admin.users.promote: True` on User A -> actions immediately unlock!
            r_tog = self.client.post(
                "/app/v1/admin/set_permissions",
                json={"user_id": user_a["id"], "permissions": {"admin.users.promote": True}},
                headers=self.admin_headers,
            )
            self.check("Admin flips ONLY admin.users.promote=True on User A -> 200", r_tog.status_code == 200, r_tog.text)
            self.check(
                "User A (after ONLY promote flipped True) GET /users/ -> 200",
                self.client.get("/app/v1/users/", headers=user_a["headers"]).status_code == 200,
            )
            self.check(
                "User A (after ONLY promote flipped True) GET /admin/get_all_permissions -> 200",
                self.client.get("/app/v1/admin/get_all_permissions", headers=user_a["headers"]).status_code == 200,
            )
            self.check(
                "User A (after ONLY promote flipped True) POST /reset-kill-switch -> 200",
                self.client.post("/reset-kill-switch", headers=user_a["headers"]).status_code == 200,
            )

            # 3B: User B gets ONLY admin.users.promote with ZERO admin action perms -> ALL MUST FAIL
            r = self.client.post(
                "/app/v1/admin/set_permissions",
                json={"user_id": user_b["id"], "permissions": {"admin.users.promote": True}},
                headers=self.admin_headers,
            )
            self.check("Admin assigns ONLY admin.users.promote to User B -> 200", r.status_code == 200, r.text)

            for label, method, path, body in [
                ("GET /users/", "GET", "/app/v1/users/", None),
                ("GET /users/deleted/list", "GET", "/app/v1/users/deleted/list", None),
                ("GET /users/{E}", "GET", f"/app/v1/users/{user_e['id']}", None),
                ("PUT /users/{E}", "PUT", f"/app/v1/users/{user_e['id']}", {"full_name": "Hack"}),
                ("POST /users/{E}/deactivate", "POST", f"/app/v1/users/{user_e['id']}/deactivate", None),
                ("POST /users/{E}/activate", "POST", f"/app/v1/users/{user_e['id']}/activate", None),
                ("POST /users/{E}/reset-password", "POST", f"/app/v1/users/{user_e['id']}/reset-password", {"new_password": "NewPass@123"}),
                ("DELETE /users/{E}", "DELETE", f"/app/v1/users/{user_e['id']}", None),
                ("POST /admin/set_permissions", "POST", "/app/v1/admin/set_permissions", {"user_id": user_e["id"], "permissions": {"user.view.self": True}}),
                ("POST /admin/account/temp_token/{E}", "POST", f"/app/v1/admin/account/temp_token/{user_e['id']}", None),
                ("POST /reset-kill-switch", "POST", "/reset-kill-switch", None),
            ]:
                resp = self.client.request(method, path, json=body, headers=user_b["headers"])
                self.check(
                    f"User B (ONLY promote, no action perms) {label} -> 403",
                    resp.status_code == 403,
                    f"{resp.status_code} {resp.text}",
                )

            # 3C: Assign promote + full admin action perms to User A (and partial to User B via bulk)
            r_bulk = self.client.post(
                "/app/v1/admin/set_permissions_bulk",
                json={
                    "all_user_permissions": [
                        {
                            "user_id": user_a["id"],
                            "permissions": {
                                "admin.users.promote": True,
                                "admin.users.view": True,
                                "admin.users.update": True,
                                "admin.users.enable": True,
                                "admin.users.disable": True,
                                "admin.users.delete": True,
                                "admin.users.restore": True,
                                "admin.anyuser.password.update": True,
                                "admin.permissions.view": True,
                                "admin.permissions.manage": True,
                                "admin.system.kill_switch": True,
                            },
                        },
                        {
                            "user_id": user_b["id"],
                            "permissions": {
                                "admin.users.promote": True,
                                "admin.users.view": True,
                            },
                        },
                    ]
                },
                headers=self.admin_headers,
            )
            self.check("Bulk set_permissions for User A + User B -> 200", r_bulk.status_code == 200, r_bulk.text)

            # User B (promote + view ONLY) can view users, CANNOT disable or kill-switch
            self.check(
                "User B (promote + view) GET /users/ -> 200",
                self.client.get("/app/v1/users/", headers=user_b["headers"]).status_code == 200,
            )
            self.check(
                "User B (promote + view) deactivate -> 403",
                self.client.post(f"/app/v1/users/{user_e['id']}/deactivate", headers=user_b["headers"]).status_code == 403,
            )

            # User A (promote + all admin action perms) executes delegated admin actions on User E
            self.check(
                "User A GET /users/ -> 200",
                self.client.get("/app/v1/users/", headers=user_a["headers"]).status_code == 200,
            )
            self.check(
                "User A PUT /users/{E} -> 200",
                self.client.put(f"/app/v1/users/{user_e['id']}", json={"full_name": "Updated by A"}, headers=user_a["headers"]).status_code == 200,
            )
            self.check(
                "User A deactivate User E -> 200",
                self.client.post(f"/app/v1/users/{user_e['id']}/deactivate", headers=user_a["headers"]).status_code == 200,
            )
            self.check(
                "User A activate User E -> 200",
                self.client.post(f"/app/v1/users/{user_e['id']}/activate", headers=user_a["headers"]).status_code == 200,
            )
            self.check(
                "User A reset password User E -> 200",
                self.client.post(
                    f"/app/v1/users/{user_e['id']}/reset-password",
                    json={"new_password": "ResetPass@123"},
                    headers=user_a["headers"],
                ).status_code == 200,
            )
            self.check(
                "User A soft-delete User E -> 200",
                self.client.delete(f"/app/v1/users/{user_e['id']}", headers=user_a["headers"]).status_code == 200,
            )
            self.check(
                "User A GET /users/deleted/list -> 200",
                self.client.get("/app/v1/users/deleted/list", headers=user_a["headers"]).status_code == 200,
            )
            self.check(
                "User A restore User E -> 200",
                self.client.post(f"/app/v1/users/{user_e['id']}/restore", headers=user_a["headers"]).status_code == 200,
            )
            self.check(
                "User A POST /reset-kill-switch -> 200",
                self.client.post("/reset-kill-switch", headers=user_a["headers"]).status_code == 200,
            )

            # User A STILL blocked on Temp Token (Sole Admin ONLY), promoting 2nd admin, and touching Sole Admin
            r = self.client.post(f"/app/v1/admin/account/temp_token/{user_e['id']}", headers=user_a["headers"])
            self.check("User A (all perms) temp_token -> 403 (Sole Admin ONLY!)", r.status_code == 403, f"{r.status_code} {r.text}")

            r = self.client.put(f"/app/v1/users/{user_e['id']}", json={"user_role": "admin"}, headers=user_a["headers"])
            self.check("User A cannot promote User E to admin (403)", r.status_code == 403, f"{r.status_code} {r.text}")

            r = self.client.delete(f"/app/v1/users/{admin_id}", headers=user_a["headers"])
            self.check("User A cannot delete Sole Admin (403)", r.status_code == 403, f"{r.status_code} {r.text}")

            r = self.client.post(
                f"/app/v1/users/{admin_id}/reset-password",
                json={"new_password": "HackPass@123"},
                headers=user_a["headers"],
            )
            self.check("User A cannot reset Sole Admin password (403)", r.status_code == 403, f"{r.status_code} {r.text}")

            # 3D: Revoke admin.users.promote from User A -> immediately loses all admin.* access
            r_rev = self.client.request(
                "DELETE",
                "/app/v1/admin/remove_permissions",
                json={"user_id": user_a["id"], "permission_keys": ["admin.users.promote"]},
                headers=self.admin_headers,
            )
            self.check("Admin removes admin.users.promote from User A -> 200", r_rev.status_code == 200, r_rev.text)
            self.check(
                "User A immediately blocked on GET /users/ after promote revoked (403)",
                self.client.get("/app/v1/users/", headers=user_a["headers"]).status_code == 403,
            )

            # =================================================================
            print("\n=== 4. REFERRED ACCOUNT DELEGATION (`refer.other_account.update`) ===")
            # =================================================================
            r_bad_ref = self.client.post(
                "/app/v1/admin/set_permissions",
                json={
                    "user_id": user_c["id"],
                    "permissions": {"refer.other_account.update": True},
                    "referred_account_ids": [admin_id],
                },
                headers=self.admin_headers,
            )
            self.check("Cannot assign Sole Admin as referred account (403)", r_bad_ref.status_code == 403, f"{r_bad_ref.status_code} {r_bad_ref.text}")

            r_self_ref = self.client.post(
                "/app/v1/admin/set_permissions",
                json={
                    "user_id": user_c["id"],
                    "permissions": {"refer.other_account.update": True},
                    "referred_account_ids": [user_c["id"]],
                },
                headers=self.admin_headers,
            )
            self.check("Cannot assign self as referred account (400)", r_self_ref.status_code == 400, f"{r_self_ref.status_code} {r_self_ref.text}")

            r_set_ref = self.client.post(
                "/app/v1/admin/set_permissions",
                json={
                    "user_id": user_c["id"],
                    "permissions": {"refer.other_account.update": True},
                    "referred_account_ids": [user_d["id"]],
                },
                headers=self.admin_headers,
            )
            self.check(
                "Admin assigns refer.other_account.update + referred_account_ids=[D] to User C -> 200",
                r_set_ref.status_code == 200 and r_set_ref.json().get("referred_account_ids") == [user_d["id"]],
                f"{r_set_ref.status_code} {r_set_ref.text}",
            )

            # User C catalog shows ONLY non-admin delegable permissions
            r_c_cat = self.client.get("/app/v1/admin/get_all_permissions", headers=user_c["headers"])
            c_vals = [p["value"] for p in r_c_cat.json().get("permissions", [])]
            self.check(
                "User C catalog contains ONLY non-admin user permissions",
                r_c_cat.status_code == 200
                and len(c_vals) > 0
                and all(not v.startswith("admin.") and v != "refer.other_account.update" for v in c_vals),
                str(c_vals),
            )

            # User C CAN view & update non-admin perms on referred User D
            self.check(
                "User C GET /users/{D} (referred) -> 200",
                self.client.get(f"/app/v1/users/{user_d['id']}", headers=user_c["headers"]).status_code == 200,
            )
            r_c_ok = self.client.post(
                "/app/v1/admin/set_permissions",
                json={
                    "user_id": user_d["id"],
                    "permissions": {"user.update.self": True, "user.history.view": True},
                },
                headers=user_c["headers"],
            )
            self.check(
                "User C updates non-admin perms on referred User D -> 200",
                r_c_ok.status_code == 200 and r_c_ok.json()["permissions"].get("user.update.self") is True,
                f"{r_c_ok.status_code} {r_c_ok.text}",
            )

            # User C CANNOT touch non-referred User E
            r_c_out = self.client.post(
                "/app/v1/admin/set_permissions",
                json={"user_id": user_e["id"], "permissions": {"user.update.self": True}},
                headers=user_c["headers"],
            )
            self.check("User C blocked on non-referred User E (403)", r_c_out.status_code == 403, f"{r_c_out.status_code} {r_c_out.text}")

            # User C CANNOT grant any admin.* permission or refer.other_account.update on User D
            for bad_perm in ("admin.users.promote", "admin.users.view", "admin.users.delete", "refer.other_account.update"):
                r_forb = self.client.post(
                    "/app/v1/admin/set_permissions",
                    json={"user_id": user_d["id"], "permissions": {bad_perm: True}},
                    headers=user_c["headers"],
                )
                self.check(
                    f"User C blocked from granting '{bad_perm}' on User D (403)",
                    r_forb.status_code == 403,
                    f"{r_forb.status_code} {r_forb.text}",
                )

            # User C CANNOT re-delegate referred_account_ids or promote User D to admin
            r_redel = self.client.post(
                "/app/v1/admin/set_permissions",
                json={
                    "user_id": user_d["id"],
                    "permissions": {"user.view.self": True},
                    "referred_account_ids": [user_e["id"]],
                },
                headers=user_c["headers"],
            )
            self.check("User C cannot re-delegate referred_account_ids (403)", r_redel.status_code == 403, f"{r_redel.status_code} {r_redel.text}")

            r_c_prom = self.client.put(
                f"/app/v1/users/{user_d['id']}",
                json={"user_role": "admin"},
                headers=user_c["headers"],
            )
            self.check("User C cannot promote User D to admin (403)", r_c_prom.status_code == 403, f"{r_c_prom.status_code} {r_c_prom.text}")

            # User C CAN remove non-admin perm from User D, CANNOT remove admin perm
            r_c_rem = self.client.request(
                "DELETE",
                "/app/v1/admin/remove_permissions",
                json={"user_id": user_d["id"], "permission_keys": ["user.update.self"]},
                headers=user_c["headers"],
            )
            self.check(
                "User C removes non-admin perm from User D -> 200",
                r_c_rem.status_code == 200 and "user.update.self" not in r_c_rem.json().get("permissions", {}),
                f"{r_c_rem.status_code} {r_c_rem.text}",
            )

            # Admin turns off refer.other_account.update -> referred_account_ids auto-cleared
            r_off = self.client.post(
                "/app/v1/admin/set_permissions",
                json={"user_id": user_c["id"], "permissions": {"refer.other_account.update": False}},
                headers=self.admin_headers,
            )
            self.check(
                "Disabling refer.other_account.update clears referred_account_ids",
                r_off.status_code == 200 and r_off.json().get("referred_account_ids") == [],
                f"{r_off.status_code} {r_off.text}",
            )

            # =================================================================
            print("\n=== 5. CHROMA/SQL HISTORY DELETE & ALREADY-DELETED GUARD ===")
            # =================================================================
            r_del_miss = self.client.delete(
                f"/app/v1/history/nonexistent_sess_{suffix}",
                headers=user_d["headers"],
            )
            self.check(
                "DELETE /history/{nonexistent} -> 200 already_deleted=True",
                r_del_miss.status_code == 200
                and r_del_miss.json().get("status") == "already_deleted"
                and r_del_miss.json().get("already_deleted") is True,
                f"{r_del_miss.status_code} {r_del_miss.text}",
            )

            r_del_all_empty = self.client.delete("/app/v1/history", headers=user_d["headers"])
            self.check(
                "DELETE /history (empty user) -> 200 already_deleted=True",
                r_del_all_empty.status_code == 200
                and r_del_all_empty.json().get("status") == "already_deleted"
                and r_del_all_empty.json().get("already_deleted") is True,
                f"{r_del_all_empty.status_code} {r_del_all_empty.text}",
            )

            r_no_uid = self.client.delete(f"/app/v1/history/some_sess_{suffix}")
            self.check(
                "DELETE /history/{id} without auth/user_id -> 422",
                r_no_uid.status_code == 422 and r_no_uid.json().get("error") == "MISSING_REQUEST_FIELD",
                f"{r_no_uid.status_code} {r_no_uid.text}",
            )

        finally:
            print("\n=== 6. CLEANUP TEMPORARY TEST USERS ===")
            for uid in self.created_user_ids:
                try:
                    self.client.delete(
                        f"/app/v1/users/{uid}",
                        params={"hard_delete": "true"},
                        headers=self.admin_headers,
                    )
                except Exception as exc:
                    print(f"  [WARN] Cleanup failed for user {uid}: {exc}")
            print(f"  Cleaned up {len(self.created_user_ids)} temporary test users.")
            self.close()

        print(f"\nSUMMARY: {self.passed} passed, {self.failed} failed")
        return 0 if self.failed == 0 else 1


def main() -> int:
    parser = argparse.ArgumentParser(description="Live RBAC & History Delete Test Suite")
    parser.add_argument("--base-url", default=BASE_URL)
    parser.add_argument("--admin-token", default=ADMIN_TOKEN)
    args = parser.parse_args()

    if not args.admin_token:
        print("ERROR: Set ADMIN_TOKEN at top of script or pass --admin-token.", file=sys.stderr)
        return 2

    tester = LiveRBACTester(base_url=args.base_url, admin_token=args.admin_token)
    return tester.run()


if __name__ == "__main__":
    raise SystemExit(main())
