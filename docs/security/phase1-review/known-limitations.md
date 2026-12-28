# Phase 1 known limitations and review exclusions

The following limitations are explicit and must remain visible until evidence changes them.

1. **No production PostgreSQL runtime activation.** The server deliberately blocks PostgreSQL activation while the full platform data set, file objects, backup/restore, and isolated recovery are not switched and verified as one system.
2. **Authentication remains SQLite by default.** The current server constructs the authentication system with SQLite database paths. PostgreSQL adapters are not evidence of active runtime integration.
3. **File bytes are not automatically remote.** Local file storage remains the default. Tigris backup configuration and active file-content storage are separate settings.
4. **Active storage is not durable across host replacement.** Render staging is Free with no persistent disk. Local SQLite/filesystem state is therefore not acceptable as durable active storage.
5. **No managed PostgreSQL instance is present in the Render workspace** at the baseline recorded on 28 December 2026.
6. **True RPO is not measured.** Backup age is a proxy only; true RPO needs an independently durable committed-write watermark and comparison with the newest restored committed write.
7. **Production RTO is not measured.** Runner restore-to-health time is not full production recovery time.
8. **Staging E2E is blocked by commit mismatch.** The live service reported `f143708689ed6c406e07efcba8250ef978ab698f`, while the candidate was `9befe08cd7c7fed3515118eed5dce4c0e6cfaff0`.
9. **Independent security review is pending.** This packet is not a report and does not certify the system.

Reviewers should test these limitations and identify additional risks. Do not downgrade severity merely because a limitation is documented.