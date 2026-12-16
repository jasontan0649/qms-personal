import { createContext, useCallback, useContext, useEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { apiRequest } from "../services/api";

export type BrandingConfig = {
  organizationName: string;
  heading: string;
  description: string;
  footerText: string;
  logoUrl: string | null;
  chimeUrl: string | null;
};

type BrandingBootstrap = {
  branding?: {
    organization_name?: string;
    heading?: string;
    description?: string;
    footer_text?: string;
    logo_url?: string | null;
  };
  notifications?: { chime_url?: string | null };
};

type BrandingContextValue = BrandingConfig & { refresh: () => Promise<void> };

export const DEFAULT_BRANDING: BrandingConfig = {
  organizationName: "Queue Management System",
  heading: "Welcome",
  description: "View the queue or get a number.",
  footerText: "",
  logoUrl: null,
  chimeUrl: null,
};

const BrandingContext = createContext<BrandingContextValue>({
  ...DEFAULT_BRANDING,
  refresh: async () => undefined,
});

export function BrandingProvider({ children }: { children: ReactNode }) {
  const [branding, setBranding] = useState<BrandingConfig>(DEFAULT_BRANDING);

  const refresh = useCallback(async () => {
    try {
      const response = await apiRequest<BrandingBootstrap>("/public/bootstrap");
      setBranding({
        organizationName: response.branding?.organization_name?.trim() || DEFAULT_BRANDING.organizationName,
        heading: response.branding?.heading?.trim() || DEFAULT_BRANDING.heading,
        description: response.branding?.description?.trim() || DEFAULT_BRANDING.description,
        footerText: response.branding?.footer_text ?? DEFAULT_BRANDING.footerText,
        logoUrl: response.branding?.logo_url ?? null,
        chimeUrl: response.notifications?.chime_url ?? null,
      });
    } catch {
      // Keep the default or last successfully loaded branding if public bootstrap is unavailable.
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const value = useMemo(() => ({ ...branding, refresh }), [branding, refresh]);
  return (
    <BrandingContext.Provider value={value}>
      <div className="app-root" style={{ "--brand-primary": "#174b70" } as CSSProperties}>
        {children}
      </div>
    </BrandingContext.Provider>
  );
}

export function useBranding() {
  return useContext(BrandingContext);
}
