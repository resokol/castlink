"use client";

import { createContext, Suspense, useContext, useEffect, useState, type ReactNode } from "react";
import { installBrowserErrorListeners } from "../lib/browser-errors";
import { AppUpdateNotice } from "./AppUpdateNotice";
import { I18nProvider } from "./I18nProvider";
import { DesignPreview } from "./DesignPreview";

const FooterActionContext = createContext<(action:{open:boolean;toggle:()=>void}|null)=>void>(()=>undefined);
const FooterSlotContext = createContext<(element: HTMLDivElement | null) => void>(() => undefined);

/** One version poller per page; only the footer moves, never the media tree. */
export function AppChrome({ children }: { children: ReactNode }) {
  useEffect(() => installBrowserErrorListeners(window), []);
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const [transportAction,setTransportAction]=useState<{open:boolean;toggle:()=>void}|null>(null);
  useEffect(() => {
    try { document.documentElement.dataset.theme = window.localStorage.getItem("studiolink-theme") === "light" ? "light" : "dark"; }
    catch { /* Restricted storage keeps the existing document theme. */ }
  }, []);
  return <I18nProvider><FooterSlotContext.Provider value={setContainer}><FooterActionContext.Provider value={setTransportAction}>
    <DesignPreview />
    {children}
    <Suspense fallback={null}><AppUpdateNotice container={container} transportAction={transportAction} /></Suspense>
  </FooterActionContext.Provider></FooterSlotContext.Provider></I18nProvider>;
}

export function AppFooterSlot({entry=false,transportAction}: {entry?:boolean;transportAction?:{open:boolean;toggle:()=>void}} = {}) {
  const setContainer = useContext(FooterSlotContext);
  const setAction=useContext(FooterActionContext);
  const toggle=transportAction?.toggle,open=transportAction?.open;
  useEffect(()=>{setAction(toggle?{open:!!open,toggle}:null);return()=>setAction(null);},[setAction,toggle,open]);
  return <div className="workspace-footer-slot" data-entry-footer={entry ? "true" : undefined} ref={setContainer} />;
}
