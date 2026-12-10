"use client";

import { useEffect, useRef } from "react";
import { usePathname, useRouter } from "next/navigation";
import { usePermissions } from "@/components/auth/permission-provider";
import { startRealtimeClient } from "@/lib/realtime/client";
import { getRouteRscTopics } from "@/lib/realtime/topics";

// Maintains one authenticated SSE connection for the dashboard layout and
// triggers `router.refresh()` only when incoming topics affect the layout or
// active route Server Components. Client-only paginated lists listen directly.
export default function AutoRefresh({ demo = false }: { demo?: boolean }) {
    const router = useRouter();
    const pathname = usePathname();
    const permissions = usePermissions();
    const pathnameRef = useRef(pathname);
    const permissionsRef = useRef(permissions);

    useEffect(() => {
        pathnameRef.current = pathname;
    }, [pathname]);

    useEffect(() => {
        permissionsRef.current = permissions;
    }, [permissions]);

    useEffect(() => {
        return startRealtimeClient({
            demo,
            onRouteRefresh: (topics, isResync) => {
                if (isResync) {
                    router.refresh();
                    return;
                }
                if (!topics || topics.length === 0) return;
                const rscTopics = getRouteRscTopics(pathnameRef.current, permissionsRef.current);
                if (topics.some((topic) => rscTopics.includes(topic))) {
                    router.refresh();
                }
            },
            onAuthRevoked: () => {
                router.refresh();
            },
        });
    }, [router, demo]);

    return null;
}
