export type PendingInvitation = { company_id: string; company_name: string; expires_at: string };
export type InvitationResult =
  | { status: "ready"; rows: PendingInvitation[] }
  | { status: "unavailable" | "unauthorized" | "failed" };

type InvitationQuery = (signal: AbortSignal) => PromiseLike<{
  data: PendingInvitation[] | null;
  error: unknown;
  status: number;
}>;

const transientStatuses = new Set([0, 408, 502, 503, 504]);

export async function readPendingInvitations(query: InvitationQuery, signal: AbortSignal): Promise<InvitationResult> {
  for (let attempt = 0; attempt < 2; attempt++) {
    signal.throwIfAborted();
    const deadline = AbortSignal.timeout(6500);
    let transient: boolean;
    try {
      const result = await query(AbortSignal.any([signal, deadline]));
      signal.throwIfAborted();
      if (!result.error && Array.isArray(result.data)) return { status: "ready", rows: result.data };
      if (result.status === 401 || result.status === 403) return { status: "unauthorized" };
      if (result.status === 429) return { status: "unavailable" };
      transient = deadline.aborted || transientStatuses.has(result.status);
    } catch (error) {
      signal.throwIfAborted();
      transient = deadline.aborted || error instanceof TypeError;
    }
    if (!transient) return { status: "failed" };
    if (attempt === 0) {
      await new Promise<void>((resolve) => {
        const finish = () => {
          clearTimeout(timer);
          signal.removeEventListener("abort", finish);
          resolve();
        };
        const timer = setTimeout(finish, 400);
        signal.addEventListener("abort", finish, { once: true });
      });
    }
  }
  return { status: "unavailable" };
}
