import Link from "next/link";
import Image from "next/image";
import { ArrowRightIcon } from "@phosphor-icons/react/ssr";
import InformationPage from "@/components/shared/InformationPage";
import "./team-refined.css";

export const metadata = {
  title: "Team",
  description: "Meet the small production-minded team behind DesaynClaw.",
};

const teamMembers = [
  {
    name: "Lloyd Dumz",
    role: "Founder / Developer / UX/UI Designer",
    focus: "Designed and built the DesaynClaw product experience end to end, from the visual interface and user flow to the engineering systems behind the workspace.",
    image: "/Team/FOUNDER-DEVELOPER-OWNER.jpg",
  },
  {
    name: "Jeigh Luis",
    role: "Co-Founder",
    focus: "Helps shape product strategy, user experience, and the practical needs of apparel production teams.",
    image: "/Team/jEIGH-LUIS CO-FOUNDER.jpg",
  },
  {
    name: "Sheila",
    role: "Social Media Manager",
    focus: "Builds community presence, customer communication, and launch updates across DesaynClaw channels.",
    image: "/Team/SHEILA-SOCIAL-MEDIA-MANAGER.jpg",
  },
  {
    name: "Ethel Jane",
    role: "Social Media Content Manager",
    focus: "Creates content, campaign materials, and product stories that explain the value of DesaynClaw.",
    image: "/Team/ethel-jane-Social-media-contents- marketing.jpg",
  },
  {
    name: "Mary S.",
    role: "Content & Marketing",
    focus: "Helps create content and marketing materials that introduce DesaynClaw and explain its tools to designers and print shops.",
    image: "/Team/MARY-DUMADAUG-CONTENT-MARKETING.png",
  },
];

const teamDetails = [
  {
    title: "What we build",
    items: [
      ["Artwork cleanup", "Background removal, crop guidance, and AI cleanup built for messy client files."],
      ["Vector-ready output", "Fast tracing workflows for logos, jersey mockups, and print shop artwork."],
      ["High-res delivery", "Upscale and export support for crisp files ready for client handoff."],
    ],
  },
  {
    title: "How we work",
    items: [
      ["Design-first output", "Every interface and file handoff is tuned for designers, sublimation shops, and apparel production workflows."],
      ["Built by operators", "We build around real repeated work: cleanup, crop, trace, upscale, preview, export, and delivery."],
      ["Private by default", "Uploaded and generated project files are designed to auto-expire after 3 days for safer production use."],
    ],
  },
];

export default function TeamPage() {
  return (
    <InformationPage>
      <section className="team-hero" aria-labelledby="team-title">
        <header className="team-intro">
          <h1 id="team-title">The people behind DesaynClaw.</h1>
          <p className="team-intro-copy">
            We bring product development, design, and community support together to make artwork preparation simpler for designers and print shops.
          </p>
        </header>
        <svg className="team-portrait-shapes" width="0" height="0" aria-hidden="true">
          <defs>
            <clipPath id="team-portrait-double" clipPathUnits="objectBoundingBox">
              <path d="M .23 0 H .77 C .9 0 1 .082 1 .19 V .315 C 1 .415 .91 .484 .79 .5 C .91 .516 1 .585 1 .685 V .81 C 1 .918 .9 1 .77 1 H .23 C .1 1 0 .918 0 .81 V .685 C 0 .585 .09 .516 .21 .5 C .09 .484 0 .415 0 .315 V .19 C 0 .082 .1 0 .23 0 Z" />
            </clipPath>
            <clipPath id="team-portrait-triple" clipPathUnits="objectBoundingBox">
              <path d="M .225 0 H .775 C .9 0 1 .05 1 .125 V .2 C 1 .267 .91 .317 .79 .333 C .91 .349 1 .399 1 .466 V .534 C 1 .601 .91 .651 .79 .667 C .91 .683 1 .733 1 .8 V .875 C 1 .95 .9 1 .775 1 H .225 C .1 1 0 .95 0 .875 V .8 C 0 .733 .09 .683 .21 .667 C .09 .651 0 .601 0 .534 V .466 C 0 .399 .09 .349 .21 .333 C .09 .317 0 .267 0 .2 V .125 C 0 .05 .1 0 .225 0 Z" />
            </clipPath>
          </defs>
        </svg>
        <div className="team-card-grid">
          {teamMembers.map((member, index) => (
            <article className="team-card" key={member.name}>
              <div className="team-portrait">
                <Image
                  src={member.image}
                  alt=""
                  fill
                  sizes="(max-width: 340px) 260px, (max-width: 620px) 44vw, (max-width: 1050px) 29vw, 210px"
                  priority={index === 0}
                />
              </div>
              <div className="team-card-body">
                <h2>{member.name}</h2>
                <p className="team-role">{member.role}</p>
                <p className="team-focus">{member.focus}</p>
              </div>
            </article>
          ))}
        </div>
      </section>

      <div className="team-details">
        {teamDetails.map(({ title, items }) => (
          <section key={title}>
            <h2>{title}</h2>
            <dl>
              {items.map(([label, description]) => (
                <div key={label}><dt>{label}</dt><dd>{description}</dd></div>
              ))}
            </dl>
          </section>
        ))}
      </div>

      <section className="team-cta" aria-label="Start using DesaynClaw">
        <p>Upload a mockup, logo, or raster artwork and turn it into a cleaner production file with DesaynClaw.</p>
        <Link href="/" className="team-cta-link">
          Start a project <ArrowRightIcon size={15} aria-hidden="true" />
        </Link>
      </section>
    </InformationPage>
  );
}
