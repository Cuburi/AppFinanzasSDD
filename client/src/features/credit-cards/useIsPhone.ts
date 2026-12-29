import { useEffect, useState } from "react";

const phoneQuery = "(max-width: 767px)";

const matchesPhone = () => typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(phoneQuery).matches;

/** True on phone-sized viewports (the layout breakpoint of the credit-card screen); false where matchMedia is unavailable. */
export const useIsPhone = () => {
  const [phone, setPhone] = useState(matchesPhone);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return undefined;
    const query = window.matchMedia(phoneQuery);
    const update = () => setPhone(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  return phone;
};
