// Changes a row as somebody would who has the database itself in hand, past every rule: to show that it is noticed, or to give an entry an older date.
export async function pastTheRules(sql: string, params: unknown[] = []): Promise<void> {
  const { ownerPool } = await import('../src/db/owner.js'); const c = await ownerPool.connect();
  try { await c.query('set session_replication_role = replica'); await c.query(sql, params); } finally { await c.query('set session_replication_role = default'); c.release(); }
}
