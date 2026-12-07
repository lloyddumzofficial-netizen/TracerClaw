import Link from "next/link";

const pages = [
  ["privacy", "Privacy Policy"],
  ["terms", "Terms of Service"],
  ["refunds", "Refund Policy"],
];

export default function PolicyNavigation({ current, additionalLink }) {
  return (
    <nav className="policy-navigation" aria-label={additionalLink ? "Related policies" : "Policies"}>
      {pages.map(([slug, label]) => (
        <Link key={slug} href={`/${slug}`} aria-current={current === slug ? "page" : undefined}>{label}</Link>
      ))}
      {additionalLink}
    </nav>
  );
}

export function PolicyContents({ items }) {
  return (
    <aside className="policy-contents">
      <nav aria-label="On this page">
        <p>On this page</p>
        <ul>
          {items.map(([id, label]) => <li key={id}><a href={`#${id}`}>{label}</a></li>)}
        </ul>
      </nav>
    </aside>
  );
}
