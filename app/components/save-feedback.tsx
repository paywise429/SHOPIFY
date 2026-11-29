import { useEffect } from "react";
import type { FetcherWithComponents } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";

// Shared save UX for settings pages: toast on success, banners for warnings/errors.

export type SaveResult = { ok: true; warning?: string } | { ok: false; errors: Record<string, string> };

export const fieldErrors = (r: unknown): Record<string, string> =>
  r && typeof r === "object" && "ok" in r && r.ok === false && "errors" in r ? (r.errors as Record<string, string>) : {};

export function useSaveToast(fetcher: FetcherWithComponents<unknown>, message = "Saved") {
  const shopify = useAppBridge();
  const data = fetcher.data as SaveResult | undefined;
  useEffect(() => {
    if (fetcher.state === "idle" && data?.ok) shopify.toast.show(message);
  }, [fetcher.state, data, shopify, message]);
}

export function SaveBanners({ result }: { result: unknown }) {
  const r = result as Partial<SaveResult> | undefined;
  if (!r || !("ok" in r)) return null;
  if (r.ok === false) return <s-banner tone="critical">Fix the highlighted fields and save again.</s-banner>;
  if (r.ok && "warning" in r && r.warning) return <s-banner tone="warning">{r.warning}</s-banner>;
  return null;
}

export function SaveButton({ busy }: { busy: boolean }) {
  return (
    <s-section>
      <s-button type="submit" variant="primary" {...(busy ? { loading: true } : {})}>
        Save
      </s-button>
    </s-section>
  );
}

/** Checkbox / switch value from FormData. */
export const isOn = (fd: FormData, name: string) => fd.get(name) !== null;

/** Turns a publishStorefront() error into a save warning. */
export const published = (error: string | null): SaveResult =>
  error ? { ok: true, warning: `Saved, but the storefront was not updated: ${error}` } : { ok: true };
