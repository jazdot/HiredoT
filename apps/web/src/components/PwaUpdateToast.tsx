import React from "react";
import { useRegisterSW } from "virtual:pwa-register/react";
import { Button, Card } from "./ui";

export function PwaUpdateToast() {
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW();

  if (!needRefresh) return null;

  return (
    <div className="fixed bottom-20 md:bottom-5 right-4 z-50">
      <Card className="p-3 flex items-center gap-3 border-gold/50 shadow-lg">
        <span className="text-xs font-medium text-inkPrimary">New HiredoT version ready</span>
        <Button size="sm" variant="gold" onClick={() => updateServiceWorker(true)}>
          Reload
        </Button>
        <button
          type="button"
          onClick={() => setNeedRefresh(false)}
          className="text-xs text-inkSecondary hover:text-inkPrimary"
        >
          Later
        </button>
      </Card>
    </div>
  );
}
