export function migratePgBoss(url: string, queues: Record<string, { concurrency: number } & Record<string, unknown>>): Promise<void>;
