import { expect, it, vi } from "vitest";
import { jsonRequest } from "../helpers/routeTestUtils";

const db = vi.hoisted(() => ({
  getUser: vi.fn(),
  from: vi.fn(),
}));
vi.mock("@/lib/supabase", () => ({ adminSupabase: { auth: { getUser: db.getUser }, from: db.from } }));
vi.mock("@/lib/rateLimit", () => ({ enforceRateLimit: async () => ({ success: true }) }));
vi.mock("@/lib/ssrf", () => ({ normalizeUserImageUrl: url => url, isAllowedStorageUrl: () => true }));

import { POST } from "@/app/api/upload/route";

it("returns one project for concurrent attempts with the same owner and upload ID", async () => {
  const projects = new Map();
  db.getUser.mockImplementation(async token => ({ data: { user: { id: token } } }));
  db.from.mockImplementation(() => ({
    insert: ([row]) => ({
      select: () => ({
        single: async () => {
          if (projects.has(row.id)) return { error: { code: "23505" } };
          projects.set(row.id, row);
          return { data: { id: row.id } };
        },
      }),
    }),
    select: () => ({
      eq: (field, id) => ({
        eq: (ownerField, owner) => ({
          maybeSingle: async () => ({
            data: projects.get(id)?.user_id === owner ? { id } : null,
          }),
        }),
      }),
    }),
  }));
  const body = { imageUrl: "https://storage.example/art.png", requestId: "d217c6f3-08c0-4949-bccc-16aaab67e13f" };
  const attempts = await Promise.all([
    POST(jsonRequest(body, { token: "first-owner" })),
    POST(jsonRequest(body, { token: "first-owner" })),
  ]);
  const results = await Promise.all(attempts.map(response => response.json()));
  expect(attempts.map(response => response.status)).toEqual([200, 200]);
  expect(results[0].projectId).toBeTruthy();
  expect(results[1].projectId).toBe(results[0].projectId);
  expect(projects.size).toBe(1);
  const otherOwner = await POST(jsonRequest(body, { token: "second-owner" }));
  expect((await otherOwner.json()).projectId).not.toBe(results[0].projectId);
  expect(projects.size).toBe(2);
});
