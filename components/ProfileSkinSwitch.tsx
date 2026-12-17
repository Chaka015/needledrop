"use client";

import { useState } from "react";
import { PROFILE_SKINS, type ProfileSkinId } from "@/lib/profileSkins";

// Shop, Night shift, Sale bin. Anyone can try a look on this page; the
// owner's pick is saved and becomes what visitors see.
export default function ProfileSkinSwitch({ initial, isOwner }: { initial: ProfileSkinId; isOwner: boolean }) {
  const [skin, setSkin] = useState<ProfileSkinId>(initial);
  const [saved, setSaved] = useState<string | null>(null);

  async function pick(id: ProfileSkinId) {
    setSkin(id);
    document.querySelector(".zp-root")?.setAttribute("data-skin", id);
    if (!isOwner) return;
    setSaved(null);
    const res = await fetch("/api/settings/profile-skin", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ skin: id }),
    });
    setSaved(res.ok ? "Saved" : "Didn't save");
  }

  return (
    <div className="zp-skins" role="group" aria-label={isOwner ? "Your profile's look" : "Try a look"}>
      <span className="zp-skins-l">{isOwner ? "Skin" : "Try a skin"}</span>
      {PROFILE_SKINS.map((s) => (
        <button key={s.id} type="button" className={`zp-sw${skin === s.id ? " on" : ""}`} aria-pressed={skin === s.id} onClick={() => pick(s.id)}>
          <i style={{ background: s.dot }} aria-hidden="true" />{s.label}
        </button>
      ))}
      {saved && <span className="zp-skins-l" role="status">{saved}</span>}
    </div>
  );
}
