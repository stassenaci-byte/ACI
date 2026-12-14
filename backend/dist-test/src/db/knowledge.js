export async function getMemorySummaryForOwner(db, ownerId) {
    const res = await db
        .prepare(`SELECT layer, COUNT(*) AS cnt
       FROM knowledge_records
       WHERE owner_id = ?
       GROUP BY layer`)
        .bind(ownerId)
        .all();
    const counts = {
        episodic: 0,
        semantic: 0,
        procedural: 0,
    };
    for (const row of res.results) {
        if (row.layer === "episodic")
            counts.episodic = Number(row.cnt);
        if (row.layer === "semantic")
            counts.semantic = Number(row.cnt);
        if (row.layer === "procedural")
            counts.procedural = Number(row.cnt);
    }
    return counts;
}
//# sourceMappingURL=knowledge.js.map