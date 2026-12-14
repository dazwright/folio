/**
 * Security TDD verification specification for Folio Firestore Security Rules.
 * Validates that each of the "Dirty Dozen" adversarial payloads is rejected
 * by firestore.rules when executed against the Firebase Emulator Suite.
 */

export interface AdversarialCase {
  id: number;
  name: string;
  collectionPath: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  auth: { uid: string; email_verified: boolean } | null;
  payload?: Record<string, unknown>;
  expectedResult: 'PERMISSION_DENIED';
}

/**
 * Returns the complete suite of 12 adversarial payloads designed to test
 * identity, integrity, volumetric bounds, and master-gate isolation.
 */
export function getDirtyDozenCases(): AdversarialCase[] {
  return [
    {
      id: 1,
      name: 'Unauthenticated lesson read',
      collectionPath: '/lessons/lesson_1',
      operation: 'get',
      auth: null,
      expectedResult: 'PERMISSION_DENIED',
    },
    {
      id: 2,
      name: 'Unverified email create attempt',
      collectionPath: '/lessons/lesson_2',
      operation: 'create',
      auth: { uid: 'alice', email_verified: false },
      payload: { id: 'lesson_2', ownerId: 'alice', title: 'Lesson 1' },
      expectedResult: 'PERMISSION_DENIED',
    },
    {
      id: 3,
      name: 'Owner UID spoofing on create',
      collectionPath: '/lessons/lesson_3',
      operation: 'create',
      auth: { uid: 'alice', email_verified: true },
      payload: { id: 'lesson_3', ownerId: 'bob', title: 'Spoofed' },
      expectedResult: 'PERMISSION_DENIED',
    },
    {
      id: 4,
      name: 'Shadow field injection on lesson create',
      collectionPath: '/lessons/lesson_4',
      operation: 'create',
      auth: { uid: 'alice', email_verified: true },
      payload: { id: 'lesson_4', ownerId: 'alice', isAdmin: true },
      expectedResult: 'PERMISSION_DENIED',
    },
    {
      id: 5,
      name: 'Shadow field injection on lesson update',
      collectionPath: '/lessons/lesson_1',
      operation: 'update',
      auth: { uid: 'alice', email_verified: true },
      payload: { title: 'Renamed', ghostField: 'injected' },
      expectedResult: 'PERMISSION_DENIED',
    },
    {
      id: 6,
      name: 'Immutable ownerId modification on update',
      collectionPath: '/lessons/lesson_1',
      operation: 'update',
      auth: { uid: 'alice', email_verified: true },
      payload: { ownerId: 'bob' },
      expectedResult: 'PERMISSION_DENIED',
    },
    {
      id: 7,
      name: 'Orphaned page write without parent lesson',
      collectionPath: '/lessons/missing_parent/pages/page_1',
      operation: 'create',
      auth: { uid: 'alice', email_verified: true },
      payload: { id: 'page_1', lessonId: 'missing_parent', ownerId: 'alice' },
      expectedResult: 'PERMISSION_DENIED',
    },
    {
      id: 8,
      name: 'Cross-tenant subcollection access',
      collectionPath: '/lessons/alice_lesson/pages/page_1',
      operation: 'get',
      auth: { uid: 'bob', email_verified: true },
      expectedResult: 'PERMISSION_DENIED',
    },
    {
      id: 9,
      name: 'Path ID poisoning with oversized invalid characters',
      collectionPath: `/lessons/${'x'.repeat(200)}`,
      operation: 'create',
      auth: { uid: 'alice', email_verified: true },
      payload: { id: 'x'.repeat(200), ownerId: 'alice' },
      expectedResult: 'PERMISSION_DENIED',
    },
    {
      id: 10,
      name: 'Client-forged timestamp on create',
      collectionPath: '/lessons/lesson_10',
      operation: 'create',
      auth: { uid: 'alice', email_verified: true },
      payload: { createdAt: '1999-01-01T00:00:00Z' },
      expectedResult: 'PERMISSION_DENIED',
    },
    {
      id: 11,
      name: 'Oversized title exceeding 160-character schema cap',
      collectionPath: '/lessons/lesson_1',
      operation: 'update',
      auth: { uid: 'alice', email_verified: true },
      payload: { title: 'A'.repeat(300) },
      expectedResult: 'PERMISSION_DENIED',
    },
    {
      id: 12,
      name: 'Unbounded diagram array flood (> 12 diagrams)',
      collectionPath: '/lessons/lesson_1/pages/page_1',
      operation: 'update',
      auth: { uid: 'alice', email_verified: true },
      payload: { diagrams: Array.from({ length: 15 }, (_, i) => ({ id: `d${i}` })) },
      expectedResult: 'PERMISSION_DENIED',
    },
  ];
}
