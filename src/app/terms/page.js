import Link from "next/link";
import { ArrowUpRightIcon } from "@phosphor-icons/react/ssr";
import PolicyPage, { PolicySection } from "@/components/shared/PolicyPage";

export default function TermsOfService() {
  return (
    <PolicyPage
      current="terms"
      title="Terms of Service"
      description="The rules that protect you, your clients, and the DesaynClaw production platform."
      updated="October 15, 2026"
      dateTime="2026-10-15"
      note="Effective when you use the service"
      contents={[
        ["acceptance", "Eligibility"],
        ["service", "The service"],
        ["responsibilities", "Your responsibilities"],
        ["ownership", "Content ownership"],
        ["credits", "Claws & purchases"],
        ["liability", "Limitations"],
        ["availability", "Availability & retention"],
        ["law", "Governing law"],
        ["changes", "Changes & contact"],
      ]}
    >
      <PolicySection id="acceptance" title="Acceptance and eligibility">
        <p>By creating an account, uploading a file, purchasing Claws, or otherwise using DesaynClaw, you agree to these Terms.</p>
        <p>You must be at least 18 years old, or have permission from a parent or legal guardian, to use the service. If you do not agree to these Terms or our Privacy Policy, do not use DesaynClaw.</p>
      </PolicySection>
      <PolicySection id="service" title="Description of the service">
        <p>DesaynClaw provides tools for artwork extraction, raster-to-vector conversion, image upscaling, background removal, mockup generation, storage, project review, and export. Features may be changed, improved, suspended, or discontinued as the product evolves.</p>
      </PolicySection>
      <PolicySection id="responsibilities" title="User responsibilities and prohibited conduct">
        <p>You are responsible for every file you upload, process, export, or use. You must own the artwork or have sufficient authorization from the relevant client, copyright owner, trademark owner, brand, team, school, or business.</p>
        <ul>
          <li>Do not process or commercially exploit protected content without authorization.</li>
          <li>Do not create counterfeit goods or impersonate a creator, brand, organization, or rights holder.</li>
          <li>Do not upload illegal, harmful, malicious, sexually explicit, threatening, or defamatory material.</li>
          <li>Do not bypass security, manipulate the Claw system, overload the service, or introduce harmful code.</li>
        </ul>
        <p>We may remove content, restrict features, suspend accounts, or terminate access when these rules are violated.</p>
      </PolicySection>
      <PolicySection id="ownership" title="Content ownership and intellectual property">
        <p>You retain the rights you already hold in uploaded files and generated outputs. DesaynClaw does not claim ownership. By uploading content, you grant us a limited, non-exclusive license to process, store, display, export, and delete that content only as needed to provide the service.</p>
        <p>Using DesaynClaw does not create or transfer copyright, trademark, merchandising, reproduction, resale, or commercial-use rights in material you do not own.</p>
        <Link className="policy-link" href="/copyright">Read the Copyright Policy <ArrowUpRightIcon size={14} aria-hidden="true" /></Link>
      </PolicySection>
      <PolicySection id="credits" title="Claws, purchases, and refunds">
        <p>DesaynClaw uses prepaid Claws for eligible processing actions. <strong>1 design = 1 Claw for Standard processing.</strong> Each separate artwork or garment panel is counted individually. A front design uses 1 Claw, and a separate back design uses another 1 Claw: front and back together use 2 Claws. One Claw does not cover every panel of a complete garment or all designs in a project.</p>
        <p>Precision SVG uses 2 Claws per design. Additional paid actions, such as generating an artwork edit, upscaling, or background removal, have their own displayed Claw cost; the Standard per-design rate does not include unlimited processing or edits. Review the cost shown before starting each paid action.</p>
        <p>Prices, usage requirements, and package availability may change. Completed operations consume the displayed number of Claws; eligible failed operations may be returned automatically.</p>
        <Link className="policy-link" href="/refunds">Review Refunds &amp; Payments <ArrowUpRightIcon size={14} aria-hidden="true" /></Link>
      </PolicySection>
      <PolicySection id="liability" title="Disclaimers and limitation of liability">
        <p><strong>To the maximum extent permitted by law,</strong> DesaynClaw is provided “as is” and “as available.” We do not guarantee uninterrupted access, error-free processing, a specific creative result, or suitability for a particular production method.</p>
        <p>DesaynClaw, DesaynBro, and their team will not be liable for indirect, incidental, special, consequential, or punitive loss arising from use of the service, including lost profits, production delays, data loss, or loss of goodwill.</p>
      </PolicySection>
      <PolicySection id="availability" title="Availability, maintenance, and data retention">
        <p>Scheduled or emergency maintenance may temporarily interrupt the service. Project files are designed for short-term workflow access and may be automatically deleted under the retention period described in our Privacy Policy. Keep independent copies of files you need for production.</p>
      </PolicySection>
      <PolicySection id="law" title="Governing law">
        <p>These Terms are governed by the laws of the Republic of the Philippines. Any dispute that cannot be resolved in good faith will be subject to the appropriate courts of the Philippines.</p>
      </PolicySection>
      <PolicySection id="changes" title="Changes and contact">
        <p>We may update these Terms to reflect changes in the service, law, security requirements, or business operations. Material changes will be communicated through the website or a revised “Last updated” date. Continued use after an update means you accept the revised Terms.</p>
        <a className="policy-link" href="https://m.me/105884602605306" target="_blank" rel="noreferrer">Contact DesaynClaw <ArrowUpRightIcon size={14} aria-hidden="true" /></a>
      </PolicySection>
    </PolicyPage>
  );
}
