import { ArrowUpRightIcon } from "@phosphor-icons/react/ssr";
import PolicyPage, { PolicySection } from "@/components/shared/PolicyPage";

const ELIGIBILITY = [
  ["Request within 7 days with no Claws used", "Full refund review"],
  ["Request within 7 days with some Claws used", "Unused portion only"],
  ["Request submitted after 7 days", "Not eligible"],
  ["Claws consumed by completed projects", "Not eligible"],
  ["Account terminated for a Terms violation", "Not eligible"],
];

export default function RefundPolicy() {
  return (
    <PolicyPage
      current="refunds"
      title="Refund & Payment Policy"
      description="How failed-job returns, unused Claws, payment reviews, and monetary refund requests are handled."
      updated="October 15, 2026"
      dateTime="2026-10-15"
      note="Applies to all Claw purchases"
      contents={[
        ["claws", "About Claws"],
        ["automatic", "Failed-job returns"],
        ["eligibility", "Refund eligibility"],
        ["request", "Request a refund"],
        ["processing", "Payment processing"],
        ["disputes", "Disputes"],
        ["law", "Governing law"],
      ]}
    >
      <PolicySection id="claws" title="About Claws">
        <p>DesaynClaw operates on a prepaid Claw system. Each eligible tool displays its processing cost before you continue. Claws are deducted when a processing request is accepted or completed under the applicable workflow.</p>
        <ul>
          <li>Claws are assigned to the account used for purchase.</li>
          <li>Claws cannot be transferred between accounts.</li>
          <li>Purchased Claws currently have no scheduled expiration date.</li>
        </ul>
      </PolicySection>
      <PolicySection id="automatic" title="Automatic in-app returns for failed jobs">
        <p>If an eligible operation fails because of a server error, provider failure, or timeout recorded by our system, the charged Claw is returned automatically to your balance. No separate request is normally required. A visible output that completed successfully is not treated as a failed job solely because the creative result did not match personal preference.</p>
      </PolicySection>
      <PolicySection id="eligibility" title="Monetary refund eligibility">
        <p>Cash refunds to the original payment method are reviewed case by case. Provider fees, settlement status, fraud checks, and the number of Claws already consumed may affect the refundable amount.</p>
        <table className="policy-eligibility" aria-label="Monetary refund eligibility">
          <thead>
            <tr><th scope="col">Situation</th><th scope="col">Outcome</th></tr>
          </thead>
          <tbody>
            {ELIGIBILITY.map(([situation, outcome]) => (
              <tr key={situation}><td>{situation}</td><td>{outcome}</td></tr>
            ))}
          </tbody>
        </table>
      </PolicySection>
      <PolicySection id="request" title="How to request a monetary refund">
        <p>Contact official DesaynClaw support within the eligibility window. Include the email address used to sign in, purchase date, amount paid, payment reference when available, and a short reason for the request.</p>
        <p>We aim to review complete requests within <strong>three to five business days</strong>. Your bank or payment provider may require additional time to post an approved refund.</p>
      </PolicySection>
      <PolicySection id="processing" title="Payment processing">
        <p>Payments may be handled by approved providers supporting QR Ph, cards, GCash, Maya, or other available methods. DesaynClaw does not store your full payment credentials. Provider processing times, fees, and verification requirements may apply.</p>
      </PolicySection>
      <PolicySection id="disputes" title="Chargebacks, fraud, and disputes">
        <p>Please contact us before opening a chargeback so we can investigate the transaction. Fraudulent or abusive disputes may lead to account restrictions, reversal of credited Claws, or suspension—particularly when connected to payment fraud, platform abuse, or violations of the Terms of Service.</p>
      </PolicySection>
      <PolicySection id="law" title="Governing law">
        <p>This policy is governed by the laws of the Republic of the Philippines. The parties should first attempt to resolve payment and refund concerns through good-faith communication before pursuing another remedy.</p>
      </PolicySection>

      <div className="policy-support">
        <div>
          <h2>Need help with a payment?</h2>
          <p>Send the transaction details to official support and we’ll review the issue with you.</p>
        </div>
        <a className="policy-link" href="https://m.me/105884602605306" target="_blank" rel="noreferrer">
          Contact support <ArrowUpRightIcon size={14} aria-hidden="true" />
        </a>
      </div>
    </PolicyPage>
  );
}
