"use client";

import { useEffect, useState } from "react";
import { useI18n } from "./I18nProvider";

type States = Record<string, string>;
type NdiBridge = {
  version: number;
  status: () => Promise<States>;
  toggle: (value: { url: string; name: string }) => Promise<States>;
  onStatus: (listener: (states: States) => void) => () => void;
};

async function outputKey(url: string) {
  const page = new URL(url);
  const identity = decodeURIComponent(page.pathname.split("/")[2]);
  const value = JSON.stringify([page.origin, page.searchParams.get("studioId"), page.searchParams.get("room"), identity, page.searchParams.get("source") || "camera"]);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("").slice(0, 24);
}

export function DirectNdiButton({ url, name, className }: { url: string; name: string; className?: string }) {
  const { locale } = useI18n();
  const [bridge, setBridge] = useState<NdiBridge>();
  const [key, setKey] = useState("");
  const [states, setStates] = useState<States>({});
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const value = (window as Window & { castlinkDesktop?: { ndiDirect?: NdiBridge } }).castlinkDesktop?.ndiDirect;
    if (value?.version !== 1) return;
    let current = true;
    setBridge(value);
    const unsubscribe = value.onStatus(next => { if (current) setStates(next); });
    void value.status().then(next => { if (current) setStates(next); }).catch(() => {});
    return () => { current = false; unsubscribe(); };
  }, []);
  useEffect(() => {
    let current = true;
    setKey(""); setFailed(false);
    if (bridge && url) void outputKey(url).then(value => { if (current) setKey(value); }).catch(() => {});
    return () => { current = false; };
  }, [bridge, url]);
  if (!bridge || !key || !url.includes("#access=")) return null;
  const state = states[key];
  const active = !!state && state !== "error" && state !== "runtime-missing";
  const label = locale === "ru"
    ? state === "runtime-missing" ? "Установите NDI Runtime" : failed || state === "error" ? "Ошибка NDI. Повторить" : active ? "Выключить NDI" : "Включить NDI"
    : locale === "zh-CN"
      ? state === "runtime-missing" ? "安装 NDI Runtime" : failed || state === "error" ? "NDI 错误，重试" : active ? "关闭 NDI" : "开启 NDI"
      : state === "runtime-missing" ? "Install NDI Runtime" : failed || state === "error" ? "NDI error. Retry" : active ? "Stop NDI" : "Start NDI";
  return <button type="button" className={className} data-ndi-state={state || "off"} aria-label={label + " · " + name}
    title={label} aria-pressed={active} disabled={busy || state === "starting" || state === "stopping"}
    onClick={() => {
      setBusy(true); setFailed(false);
      void bridge.toggle({ url, name }).then(setStates).catch(() => setFailed(true)).finally(() => setBusy(false));
    }}><span>{state === "source" ? "● NDI" : active ? "◌ NDI" : failed || state === "error" || state === "runtime-missing" ? "! NDI" : "NDI"}</span></button>;
}
