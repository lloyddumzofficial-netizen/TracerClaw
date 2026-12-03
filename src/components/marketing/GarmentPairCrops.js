import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import CropModal from "../workspace/CropModal";
import { CheckCircleIcon, CloudArrowUpIcon, LockSimpleIcon, TShirtIcon } from "@phosphor-icons/react/ssr";
import styles from "./NewProjectModal.module.css";
import dashboardStyles from "./MemberDashboard.module.css";

const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"];

export default function GarmentPairCrops({ onCropOpenChange, onCropsReady, submitting }) {
  const [front, setFront] = useState(null);
  const [back, setBack] = useState(null);
  const [file, setFile] = useState(null);
  const [source, setSource] = useState(null);
  const [error, setError] = useState("");
  const [dragActive, setDragActive] = useState(false);
  const fileInput = useRef(null);
  const frontBlob = useRef(null);
  const side = front ? "Back" : "Front";

  useEffect(() => {
    if (!file) return;
    const url = URL.createObjectURL(file);
    setSource(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  useEffect(() => () => { if (front) URL.revokeObjectURL(front); }, [front]);
  useEffect(() => () => { if (back) URL.revokeObjectURL(back); }, [back]);

  function selectImage(selected) {
    if (!selected) return;
    if (!IMAGE_TYPES.includes(selected.type)) {
      setError("Choose a PNG, JPG, or WebP image.");
      return;
    }
    setError("");
    setFile(selected);
    onCropOpenChange(true);
  }

  function closeCrop() {
    setFile(null);
    setSource(null);
    onCropOpenChange(false);
  }

  function resetCrops() {
    frontBlob.current = null;
    onCropsReady(null);
    setFront(null);
    setBack(null);
    setError("");
    closeCrop();
  }

  return <section className={styles.garmentPairCrops} aria-label="Front and back crops">
    <div className={styles.pairPreviews} data-ready={Boolean(front && back)}>
      {[[front, "Front"], [back, "Back"]].map(([preview, label]) => {
        const active = !back && side === label;
        const Icon = active ? TShirtIcon : LockSimpleIcon;
        return <div key={label} data-active={active} aria-current={active ? "step" : undefined}>
          {back ? <div className={styles.pairPreviewImage}><img src={preview} alt={`${label} torso crop`} /></div>
            : preview ? <CheckCircleIcon className={styles.cropReadyCheck} size={22} weight="duotone" aria-hidden="true" />
              : <Icon size={22} weight="duotone" aria-hidden="true" />}
          <span><strong>{label}</strong><small>{preview ? "Crop ready" : active ? "Current step" : "After front crop"}</small></span>
          {back && label === "Back" && <button type="button" className={`ui-cancel ${styles.pairReset}`} aria-label="Reset crops" disabled={submitting} onClick={resetCrops}>Reset</button>}
        </div>;
      })}
    </div>
    {!back && <div className={styles.pairCropEditor}>
      <h3>Crop the {side.toLowerCase()} torso</h3>
      <p>Keep the main body panel. Leave out sleeves and background.</p>
      <input ref={fileInput} type="file" hidden accept="image/png,image/jpeg,image/webp" onChange={event => {
        selectImage(event.target.files?.[0]);
        event.target.value = "";
      }} />
      <div className={`${dashboardStyles.dropZone} ${styles.pairDropZone}`} data-drag-active={dragActive}
          onDragOver={event => {
            if (!event.dataTransfer.types.includes("Files")) return;
            event.preventDefault();
            event.stopPropagation();
            const items = Array.from(event.dataTransfer.items).filter(item => item.kind === "file");
            const supported = !items.length || items.some(item => !item.type || IMAGE_TYPES.includes(item.type));
            event.dataTransfer.dropEffect = supported ? "copy" : "none";
            setDragActive(supported);
          }}
          onDragLeave={event => {
            if (!event.currentTarget.contains(event.relatedTarget)) setDragActive(false);
          }}
          onDrop={event => {
            if (!event.dataTransfer.types.includes("Files")) return;
            event.preventDefault();
            event.stopPropagation();
            setDragActive(false);
            const files = Array.from(event.dataTransfer.files);
            selectImage(files.find(item => IMAGE_TYPES.includes(item.type)) || files[0]);
          }}>
          <CloudArrowUpIcon size={28} weight="duotone" aria-hidden="true" />
          <div><p>Choose a file or drag &amp; drop it here</p><small>PNG, JPG, JPEG, and WebP</small></div>
          <button type="button" className={styles.pairBrowse} aria-label={`Browse file for ${side.toLowerCase()}`} onClick={() => fileInput.current?.click()}>Browse File</button>
      </div>
    </div>}
    {error && <p role="alert">{error}</p>}
    {front && !back && <button type="button" onClick={resetCrops} className="ui-cancel">Reset crops</button>}
    {source && createPortal(
      <CropModal show localSource={source} garmentSide={side} onClose={closeCrop} onLocalCrop={blob => {
        const preview = URL.createObjectURL(blob);
        if (front) {
          setBack(preview);
          onCropsReady({ front: frontBlob.current, back: blob });
        } else {
          frontBlob.current = blob;
          setFront(preview);
          onCropsReady({ front: blob });
        }
      }} />,
      document.body,
    )}
  </section>;
}
