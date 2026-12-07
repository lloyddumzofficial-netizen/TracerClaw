import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, expect, it } from "vitest";

let db;

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE TABLE profiles (id uuid PRIMARY KEY, credits integer NOT NULL);
    CREATE TABLE projects (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid REFERENCES profiles(id),
      trace_type text, ai_prompt text, name text, original_image_url text, generated_image_url text,
      created_at timestamptz NOT NULL DEFAULT now(), credit_deducted boolean, refunded boolean,
      failed_at timestamptz, failed_step text
    );
    CREATE TABLE credit_logs (user_id uuid, action text, amount integer);
  `);
  for (const file of [
    "021_generation_attempt_idempotency.sql",
    "023_fix_generation_attempt_timestamp_type.sql",
    "047_garment_pair_claims.sql",
    "048_garment_pair_side_retry.sql",
  ]) {
    await db.exec(readFileSync(`database/migrations/${file}`, "utf8"));
  }
}, 60_000);

afterAll(async () => { await db?.close(); });

it("retries only the refunded side from the same crop and charges once across replays", async () => {
  const user = randomUUID();
  const workspace = randomUUID();
  await db.query("INSERT INTO profiles VALUES ($1, 2)", [user]);
  const created = await db.query(
    "SELECT claim_garment_pair($1, $2, 'front.png', 'back.png', $2::uuid::text, 'Jersey', 'ERASE_LOGOS') AS claim",
    [user, workspace],
  );
  const pair = created.rows[0].claim.pair;
  await db.query("UPDATE garment_pairs SET workflow_run_id = 'run' WHERE project_id = $1", [workspace]);
  const retry = async (owner, side, attempt) => (await db.query(
    "SELECT claim_garment_pair_side_retry($1,$2,$3,$4) AS claim", [owner, workspace, side, attempt],
  )).rows[0].claim;
  const refund = async attempt => (await db.query(
    "SELECT status FROM refund_generation_attempt($1,$2,'Refund','NO_SAVED_OUTPUT')", [user, attempt],
  )).rows[0].status;

  expect((await retry(user, "front", pair.front_attempt_id)).status).toBe("not_retryable");
  expect(await refund(pair.front_attempt_id)).toBe("refunded");
  await db.query("UPDATE generation_attempts SET status = 'completed', result_url = 'back-result.png' WHERE id = $1", [pair.back_attempt_id]);
  await db.query("UPDATE projects SET generated_image_url = 'back-result.png' WHERE id = $1", [pair.back_project_id]);
  expect((await retry(randomUUID(), "front", pair.front_attempt_id)).status).toBe("not_found");
  expect((await retry(user, "back", pair.back_attempt_id)).status).toBe("not_retryable");
  const results = await Promise.all([retry(user, "front", pair.front_attempt_id), retry(user, "front", pair.front_attempt_id)]);
  expect(results.map(result => result.status).sort()).toEqual(["already_claimed", "charged"]);
  const [first, second] = results.map(result => result.pair);
  expect(first.front_attempt_id).toBe(second.front_attempt_id);
  expect(first.front_attempt_id).not.toBe(pair.front_attempt_id);
  expect(first.front_retry_pending).toBe(true);
  expect(first.back_attempt_id).toBe(pair.back_attempt_id);
  expect(first.back_retry_pending).toBe(false);
  const projects = await db.query("SELECT original_image_url, generated_image_url FROM projects WHERE id IN ($1,$2) ORDER BY original_image_url",
    [pair.front_project_id, pair.back_project_id]);
  expect(projects.rows).toEqual([
    { original_image_url: "back.png", generated_image_url: "back-result.png" },
    { original_image_url: "front.png", generated_image_url: null },
  ]);
  expect((await db.query("SELECT credits FROM profiles WHERE id = $1", [user])).rows[0].credits).toBe(0);
  expect(await refund(first.front_attempt_id)).toBe("refunded");
  expect((await retry(user, "front", pair.front_attempt_id)).status).toBe("already_claimed");
  expect((await db.query("SELECT credits FROM profiles WHERE id = $1", [user])).rows[0].credits).toBe(1);
});
