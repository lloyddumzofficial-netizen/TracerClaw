import WorkspaceVideoGuide from "@/components/marketing/WorkspaceVideoGuide";

export default function ExtractionIntro({ refinement }) {
  return <WorkspaceVideoGuide
    title={refinement ? "Design Refined" : "Design Extract"}
    lead={refinement ? "Clean up your flat artwork." : "Separate your artwork into editable layers."}
    description={refinement ? "Compare three refined versions with your original and choose the one you prefer." : "Review the extracted graphics, arrange them on the canvas, and export your layers for further edits."}
    video="/video_marketing/modal-video-for%20garment.mp4"
    aspectRatio="962 / 720"
  />;
}
