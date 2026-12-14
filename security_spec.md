# Folio Security Specification (Phase 0: Payload-First Security TDD)

## 1. Data Invariants
1. **Strict Ownership Isolation**: Every `/users/{userId}`, `/lessons/{lessonId}`, and `/lessons/{lessonId}/pages/{pageId}` document is strictly private to its authenticated, email-verified owner (`request.auth.uid`). No cross-user reads or writes are permitted.
2. **Master Gate Relational Sync**: A `LessonPage` at `/lessons/{lessonId}/pages/{pageId}` cannot be read, created, updated, or deleted unless its parent `/lessons/{lessonId}` exists and has `ownerId == request.auth.uid`.
3. **Immutable Lineage & Temporal Integrity**: `ownerId`, `uid`, `lessonId`, `id`, `sequenceNumber`, `pageType`, and `createdAt` are immutable after creation. Both `createdAt` (on create) and `updatedAt` (on create/update) must strictly equal `request.time`.
4. **Volumetric & Structural Boundaries**: Every string and array enforces explicit `.size()` ceilings synchronized with `firebase-blueprint.json` to prevent resource exhaustion and shadow-field injection.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Unauthenticated Read/Write**: Attempting to read `/lessons/lesson-1` when `request.auth == null`.
2. **Unverified Email Spoof**: Authenticated user with `email_verified: false` attempting to create a lesson.
3. **Identity Spoofing on Create**: User `alice` attempting to create a lesson with `ownerId: "bob"`.
4. **Shadow Field Injection on Create**: Creating a lesson with an unexpected ghost field `isAdmin: true`.
5. **Shadow Update / Ghost Field**: Updating a lesson while injecting `role: "admin"` outside `affectedKeys().hasOnly(...)`.
6. **Immutable Owner Tampering**: Updating an existing lesson to change `ownerId` from `alice` to `bob`.
7. **Orphaned Page Creation**: Creating `/lessons/nonexistent/pages/page-1` where parent lesson does not exist.
8. **Cross-Tenant Page Hijack**: User `bob` attempting to create or list pages under `/lessons/alice-lesson/pages`.
9. **Path ID Poisoning**: Attempting to write `/lessons/../../etc/passwd` or a 200-char invalid ID violating `^[a-zA-Z0-9_\-]+$`.
10. **Client-Forged Timestamp**: Creating a lesson with a backdated client timestamp instead of `request.time`.
11. **Value Poisoning / Oversized String**: Updating a lesson `title` to a 500-character string exceeding `maxLength: 160`.
12. **Unbounded Array Flood**: Updating a page with 15 diagrams (exceeding max `12`) or invalid diagram element type.
