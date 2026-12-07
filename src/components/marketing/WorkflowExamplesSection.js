import { ArrowUpRightIcon } from "@phosphor-icons/react/ssr";
import Image from "next/image";
import styles from "./WorkflowExamplesSection.module.css";

// Stock portraits from https://tabler.io/avatars, sourced from Unsplash.
const WORKFLOWS = [
  {
    title: "Prepare a logo for print",
    role: "Print shop owner",
    description: "Turn a low-resolution client logo into an editable SVG for production.",
    portrait: "laurence-cruz",
  },
  {
    title: "Extract a jersey design",
    role: "Jersey designer",
    description: "Extract flat artwork from front and back mockups for the print layout.",
    portrait: "chandri-anggara",
  },
  {
    title: "Upscale artwork for sublimation",
    role: "Sublimation staff",
    description: "Increase the image resolution before placing artwork on the print template.",
    portrait: "leilani-angel",
  },
  {
    title: "Separate artwork into layers",
    role: "Freelance layout artist",
    description: "Isolate design elements and backgrounds so you can revise them separately.",
    portrait: "jake-nackos",
  },
  {
    title: "Create product cutouts",
    role: "Small apparel brand",
    description: "Remove the background from a product photo for your online store.",
    portrait: "prince-akachi",
  },
  {
    title: "Package files for handoff",
    role: "Production assistant",
    description: "Export your artwork and bundle the project files for the production team.",
    portrait: "gabrielle-henderson",
  },
];

export default function WorkflowExamplesSection() {
  return (
    <section className={styles.section} aria-labelledby="workflow-examples-title">
      <header className={styles.heading}>
        <h2 id="workflow-examples-title">Artwork workflows by role</h2>
        <p>Examples for print shops, designers, and apparel teams.</p>
      </header>
      <div className={styles.grid}>
        {WORKFLOWS.map(({ title, role, description, portrait }) => (
          <article className={styles.card} key={role}>
            <div className={styles.copy}>
              <h3>{title}</h3>
              <p>{description}</p>
            </div>
            <footer className={styles.persona}>
              <span>{role}</span>
              <div className={styles.photo}>
                <Image
                  className={styles.avatar}
                  src={`/testimonials/${portrait}.webp`}
                  alt=""
                  width={48}
                  height={48}
                  unoptimized
                />
                <span>Stock photo</span>
              </div>
            </footer>
          </article>
        ))}
      </div>
      <a className={styles.workspaces} href="#workspace-tools">
        Explore workspaces <ArrowUpRightIcon size={14} aria-hidden="true" />
      </a>
    </section>
  );
}
