// Tiny client-side counter of in-flight server actions. Realtime refreshes
// defer while an action runs: refreshing concurrently would compete for the
// database pool and could land without the action's own committed change.
let pendingActions = 0;
const idleListeners = new Set<() => void>();

// Wraps a server-action promise; the counter covers its whole round-trip.
export function trackAction<T>(promise: Promise<T>): Promise<T> {
    pendingActions += 1;
    return promise.finally(() => {
        pendingActions = Math.max(0, pendingActions - 1);
        if (pendingActions === 0) {
            for (const listener of Array.from(idleListeners)) {
                listener();
            }
        }
    });
}

export function hasPendingActions(): boolean {
    return pendingActions > 0;
}

export function subscribeActionsIdle(listener: () => void): () => void {
    idleListeners.add(listener);
    return () => {
        idleListeners.delete(listener);
    };
}
