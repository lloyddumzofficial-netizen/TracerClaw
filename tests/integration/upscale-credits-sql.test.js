import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { expect, it } from "vitest";

it("grants the QR Ph pack once and reserves and refunds only the appropriate Upscale Credits", async () => {
  const db = new PGlite();
  const owner = "10000000-0000-4000-8000-000000000001";
  const other = "10000000-0000-4000-8000-000000000002";
  const payment = "20000000-0000-4000-8000-000000000001";
  try {
    await db.exec(`
      CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
      CREATE SCHEMA auth;
      CREATE TABLE auth.users(id uuid PRIMARY KEY);
      CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS 'SELECT NULL::uuid';
      CREATE TABLE public.profiles (id uuid PRIMARY KEY, credits integer NOT NULL);
      CREATE TABLE public.credit_logs (user_id uuid, action text, amount integer);
      CREATE TABLE public.projects (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES auth.users(id), name text, trace_type text,
        original_image_url text, ai_prompt text, generated_image_url text, client_request_id text,
        credit_deducted boolean DEFAULT false, refunded boolean DEFAULT false, failed_at timestamptz, failed_step text
      );
      CREATE UNIQUE INDEX ON public.projects (user_id, trace_type, client_request_id) WHERE client_request_id IS NOT NULL;
    `);
    for (const file of ["019_setup_paymongo_payments.sql", "049_upscale_credits.sql"]) {
      await db.exec(await readFile(`database/migrations/${file}`, "utf8"));
    }
    await db.query("INSERT INTO auth.users VALUES ($1), ($2)", [owner, other]);
    await db.query("INSERT INTO profiles VALUES ($1, 20)", [owner]);
    await db.query(`INSERT INTO paymongo_payments (id, user_id, email, plan, credits, amount, paymongo_payment_intent_id)
      VALUES ($1, $2, 'test@example.test', 'upscalepilot', 10, 8900, 'pi_correct')`, [payment, owner]);

    const grant = async (intent = "pi_correct", amount = 8900) => (await db.query(
      "SELECT grant_paymongo_upscale_credits($1, 'pay_confirmed', $2, $3, 'PHP') AS granted", [payment, intent, amount],
    )).rows[0].granted;
    const balance = async () => (await db.query("SELECT balance FROM upscale_credit_balances WHERE user_id = $1", [owner])).rows[0]?.balance;
    const claim = async (key, resolution, user = owner) => (await db.query(
      "SELECT * FROM claim_upscale_credits($1, 'https://example.test/image.png', $2, $3)", [user, key, resolution],
    )).rows[0];
    const refund = async (project, user = owner) => (await db.query(
      "SELECT refund_upscale_credits($1, $2, 2048, 2048) AS refunded", [user, project],
    )).rows[0].refunded;

    await expect(grant("pi_wrong")).rejects.toThrow(/does not match/);
    await expect(grant("pi_correct", 8800)).rejects.toThrow(/does not match/);
    expect(await balance()).toBeUndefined();
    expect(await grant()).toBe(true);
    expect(await grant()).toBe(false);
    expect(await balance()).toBe(10);
    const two = await claim("first", "2K");
    const four = await claim("second", "4K");
    expect(two.status).toBe("claimed");
    expect(four.status).toBe("claimed");
    expect(await claim("second", "2K")).toEqual({ status: "already_claimed", project_id: four.project_id });
    expect(await balance()).toBe(7);
    expect((await claim("first", "4K", other)).status).toBe("insufficient_credits");
    expect(await refund(four.project_id, other)).toBe(false);
    expect(await refund(four.project_id)).toBe(true);
    expect(await refund(four.project_id)).toBe(false);
    expect(await balance()).toBe(9);
    await db.query("UPDATE projects SET generated_image_url = 'https://example.test/result.png' WHERE id = $1", [two.project_id]);
    expect(await refund(two.project_id)).toBe(false);
    expect(await balance()).toBe(9);
    expect((await db.query("SELECT credits FROM profiles WHERE id = $1", [owner])).rows[0].credits).toBe(20);
    expect((await db.query(`SELECT has_table_privilege('authenticated', 'upscale_credit_balances', 'UPDATE') AS can_update,
      has_function_privilege('authenticated', 'refund_upscale_credits(uuid,uuid,integer,integer)', 'EXECUTE') AS can_refund`)).rows[0])
      .toEqual({ can_update: false, can_refund: false });
  } finally {
    await db.close();
  }
});
