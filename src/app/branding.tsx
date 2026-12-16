import { createContext, useContext, type CSSProperties, type ReactNode } from "react";

export type BrandingConfig = {
  organizationName: string;
  heading: string;
  description: string;
  footerText: string;
  logoUrl: string | null;
};

export const DEFAULT_BRANDING: BrandingConfig = {
  organizationName: "Queue Management System",
  heading: "Welcome",
  description: "View the queue or get a number.",
  footerText: "",
  logoUrl: null,
};

const BrandingContext = createContext<BrandingConfig>(DEFAULT_BRANDING);

export function BrandingProvider({ children }: { children: ReactNode }) {
  return (
    <BrandingContext.Provider value={DEFAULT_BRANDING}>
      <div className="app-root" style={{ "--brand-primary": "#174b70" } as CSSProperties}>
        {children}
      </div>
    </BrandingContext.Provider>
  );
}

export function useBranding() {
  return useContext(BrandingContext);
}
