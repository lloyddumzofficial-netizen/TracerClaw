import Link from "next/link";
import { ArrowUpRightIcon } from "@phosphor-icons/react/ssr";
import PolicyPage, { PolicySection } from "@/components/shared/PolicyPage";

const FAQ_ITEMS = [
  {
    question: "What happens to the files I upload?",
    answer: "Your source files and generated outputs are processed only to provide the workspace tools you request. They remain available in your project history for up to three days, then our cleanup system permanently removes them from cloud storage. You can also delete a project sooner.",
  },
  {
    question: "Do you use my artwork to train AI models?",
    answer: "No. We do not use uploaded artwork to train AI models without your explicit consent, and we do not sell your uploaded files or use them as public datasets.",
  },
  {
    question: "Who owns uploaded and generated files?",
    answer: "You retain the rights you already hold in your source material and resulting files. DesaynClaw does not claim ownership. You remain responsible for ensuring you have permission to process any copyrighted or trademarked content.",
  },
  {
    question: "What account information is retained?",
    answer: "We keep the minimum account, transaction, usage, and technical information needed to authenticate you, manage Claws, secure the service, troubleshoot issues, and meet legal obligations.",
  },
];

export default function PrivacyPolicy() {
  return (
    <PolicyPage
      current="privacy"
      title="Privacy Policy"
      description="A clear explanation of how DesaynClaw processes, protects, retains, and removes your files and account information."
      updated="November 10, 2026"
      dateTime="2026-11-10"
      contents={[
        ["files", "Files & processing"],
        ["retention", "Retention & deletion"],
        ["ownership", "Your artwork"],
        ["account-data", "Account information"],
        ["payments", "Payments & Claws"],
        ["providers", "Service providers"],
        ["choices", "Choices & contact"],
        ["frequently-asked-questions", "Frequently asked questions"],
      ]}
    >
      <PolicySection id="files" title="Files and processing">
        <p>When you use DesaynClaw, we process the files you submit and the outputs created by the tools you choose. This may include source images, extracted artwork, upscaled images, transparent assets, SVG files, mockups, and export packages.</p>
        <ul>
          <li>Files are processed to deliver the requested service.</li>
          <li>Project data supports previews, history, downloads, and exports.</li>
          <li>Uploaded files are not sold or used for unrelated advertising.</li>
        </ul>
      </PolicySection>

      <PolicySection id="retention" title="Retention and deletion">
        <p>Original uploads, processed outputs, and vector files are kept in your project history for no longer than three days. Our scheduled cleanup system then permanently removes them from cloud storage. You may manually delete a project earlier when that control is available.</p>
        <p>To prevent repeat free-trial claims, we retain a minimal trial receipt and keyed hashes of the Google account identifier and normalized email after account deletion. These records are used only for trial eligibility and fraud prevention, not advertising. Trial browser identifiers are retained for up to 90 days; short-lived verification records are removed after expiry. This is separate from the three-day artwork retention period.</p>
      </PolicySection>

      <PolicySection id="ownership" title="Ownership and permitted use">
        <p>DesaynClaw does not claim ownership of your uploaded files or generated outputs. You retain the rights you hold in that content. You are responsible for having the necessary permission to process client artwork, trademarks, logos, characters, and copyrighted material.</p>
        <Link className="policy-link" href="/copyright">Read our Copyright Policy <ArrowUpRightIcon size={14} aria-hidden="true" /></Link>
      </PolicySection>

      <PolicySection id="account-data" title="Account and technical information">
        <p>When you sign in, we may retain basic profile details supplied by the authentication provider, such as your name, email address, and profile image. We also process usage records, project metadata, IP address, browser and device information, security events, and rate-limit data when needed to operate and protect the service. We never receive your Google password.</p>
      </PolicySection>

      <PolicySection id="payments" title="Payments and Claws">
        <p>We process the purchase and transaction information needed to verify payments, credit Claws, prevent fraud, and provide customer support. Payment providers may process billing details under their own privacy terms.</p>
        <Link className="policy-link" href="/refunds">Review Refunds &amp; Payments <ArrowUpRightIcon size={14} aria-hidden="true" /></Link>
      </PolicySection>

      <PolicySection id="providers" title="Infrastructure and service providers">
        <p>DesaynClaw uses trusted infrastructure, authentication, storage, processing, analytics, and payment providers where necessary to run the service. Access is limited to the operational purpose involved. We do not sell your personal information or uploaded artwork.</p>
      </PolicySection>

      <PolicySection id="choices" title="Your choices and contact">
        <p>You may delete eligible projects, stop using the service, or request help with account information. Contact us if you have a privacy question, deletion request, or concern about how your information is handled.</p>
        <a className="policy-link" href="https://m.me/105884602605306" target="_blank" rel="noreferrer">
          Contact privacy support <ArrowUpRightIcon size={14} aria-hidden="true" />
        </a>
      </PolicySection>

      <PolicySection id="frequently-asked-questions" title="Frequently asked questions">
        <dl className="policy-questions">
          {FAQ_ITEMS.map(({ question, answer }) => (
            <div key={question}>
              <dt>{question}</dt>
              <dd>{answer}</dd>
            </div>
          ))}
        </dl>
      </PolicySection>
    </PolicyPage>
  );
}
