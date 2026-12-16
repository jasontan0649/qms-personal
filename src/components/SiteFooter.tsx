import { useBranding } from "../app/branding";

export function SiteFooter() {
  const branding = useBranding();
  const footerText = branding.footerText.trim();

  return (
    <footer className="site-footer">
      <span>{footerText || branding.organizationName}</span>
    </footer>
  );
}
