"use client";

import { useEffect, useState } from "react";
import { cx } from "@/components/ui";

/**
 * The app's own icon, the one its site declares, over its initial: the initial shows until the icon has loaded,
 * and stays when the site has none. `site` is the host the app is at: the browser keeps the answer for a day, and
 * an app moved to another site asks again.
 */
export function AppIcon({ appId, name, site, className }: { appId: string; name: string; site: string; className?: string }) {
  // Loaded after hydration, so its load and error events are never missed.
  const [src, setSrc] = useState<string>();
  const [loaded, setLoaded] = useState(false);
  useEffect(() => setSrc(`/api/apps/${appId}/icon?site=${encodeURIComponent(site)}`), [appId, site]);
  return (
    <span aria-hidden="true" className={cx("relative flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-2xl border bg-card text-2xl", !loaded && "text-muted-foreground", className)}>
      {!loaded && <span className="font-medium uppercase">{name.trim().charAt(0) || "?"}</span>}
      {src && (
        <img
          src={src}
          alt=""
          referrerPolicy="no-referrer"
          onLoad={(e) => setLoaded(e.currentTarget.naturalWidth > 0)}
          onError={() => setSrc(undefined)}
          className={cx("size-8 object-contain", !loaded && "absolute opacity-0")}
        />
      )}
    </span>
  );
}
