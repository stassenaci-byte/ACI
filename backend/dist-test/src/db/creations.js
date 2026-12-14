export async function listCreationsForOwner(db, ownerId, limit = 100) {
    const res = await db
        .prepare(`SELECT id, title, category, summary, r2_key, updated_at
       FROM creations
       WHERE owner_id = ?
       ORDER BY updated_at DESC
       LIMIT ?`)
        .bind(ownerId, Math.min(200, Math.max(1, limit)))
        .all();
    return res.results;
}
//# sourceMappingURL=creations.js.map