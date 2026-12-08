// The design the personalizer saved last (features.jsx handleSaveOrderDesign), kept for the
// mockup preview and for checking it out.
export const PENDING_ORDER_STORAGE_KEY = 'personalizer:pendingOrder';

/** The saved design's details, or null. */
export function readPendingOrder() {
    for (const storage of [sessionStorage, localStorage]) {
        try {
            const stored = storage.getItem(PENDING_ORDER_STORAGE_KEY);
            if (stored) return JSON.parse(stored);
        } catch {
            // Unreadable entry: try the next storage.
        }
    }
    return null;
}
