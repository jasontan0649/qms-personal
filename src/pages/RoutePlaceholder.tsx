type RoutePlaceholderProps = {
  section: string;
  title: string;
  description: string;
};

export function RoutePlaceholder({ section, title, description }: RoutePlaceholderProps) {
  return (
    <section className="page-placeholder">
      <p className="eyebrow">{section}</p>
      <h1>{title}</h1>
      <p>{description}</p>
    </section>
  );
}
