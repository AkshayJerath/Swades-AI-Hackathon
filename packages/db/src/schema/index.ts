import { pgTable, text, integer, timestamp, pgEnum } from "drizzle-orm/pg-core"

export const chunkStatusEnum = pgEnum("chunk_status", ["pending", "uploaded", "acked"])

export const recordings = pgTable("recordings", {
    id: text("id").primaryKey(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
})

export const chunks = pgTable("chunks", {
    id: text("id").primaryKey(),
    recordingId: text("recording_id")
        .notNull()
        .references(() => recordings.id, { onDelete: "cascade" }),
    bucketKey: text("bucket_key").notNull(),
    sequenceNumber: integer("sequence_number").notNull(),
    durationMs: integer("duration_ms").notNull(),
    status: chunkStatusEnum("status").default("pending").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    ackedAt: timestamp("acked_at"),
})