import Link from "next/link";
import InformationPage from "./InformationPage";
import PolicyNavigation, { PolicyContents } from "./PolicyNavigation";
import "@/app/policy-pages.css";

export default function PolicyPage({ current, title, description, updated, dateTime, note, contents, children }) {
  return (
    <InformationPage>
      <PolicyNavigation current={current} />
      <div className="policy-layout">
        <header className="policy-header">
          <h1 id="policy-title">{title}</h1>
          <p className="policy-description">{description}</p>
          <p className="policy-updated">
            <span>Last updated <time dateTime={dateTime}>{updated}</time></span>
            {note && <span>{note}</span>}
          </p>
        </header>
        <PolicyContents items={contents} />
        <article className="policy-document" aria-labelledby="policy-title">{children}</article>
      </div>
      <footer className="policy-footer">
        <PolicyNavigation current={current} additionalLink={<Link href="/copyright">Copyright Policy</Link>} />
      </footer>
    </InformationPage>
  );
}

export function PolicySection({ id, title, children }) {
  return (
    <section id={id} className="policy-section">
      <h2>{title}</h2>
      {children}
    </section>
  );
}
