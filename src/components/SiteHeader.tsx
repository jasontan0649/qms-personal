import { useEffect, useState } from "react";
import { Link } from "react-router";
import { useBranding } from "../app/branding";

type SiteHeaderProps = {
  context: string;
};

export function SiteHeader({ context }: SiteHeaderProps) {
  const branding = useBranding();
  const [logoFailed, setLogoFailed] = useState(false);

  useEffect(() => setLogoFailed(false), [branding.logoUrl]);

  return (
    <header className="site-header">
      <Link className="brand-link" to="/" aria-label={`${branding.organizationName} home`}>
        {branding.logoUrl && !logoFailed ? (
          <img className="brand-logo" src={branding.logoUrl} alt="" referrerPolicy="no-referrer" onError={() => setLogoFailed(true)} />
        ) : (
          <span className="brand-mark" aria-hidden="true">Q</span>
        )}
        <span className="brand-copy">
          <strong>{branding.organizationName}</strong>
          <span className={context === "Queue Dashboard" ? "brand-context brand-context--dashboard" : "brand-context"}>{context}</span>
        </span>
      </Link>
    </header>
  );
}
