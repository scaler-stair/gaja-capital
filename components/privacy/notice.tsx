import { noticeSections, NOTICE_VERSION } from "@/lib/privacy";

/** The privacy notice body, shared by the public /privacy page and the consent screen. */
export function PrivacyNotice() {
  return (
    <div className="space-y-6">
      {noticeSections().map((section) => (
        <section key={section.heading}>
          <h2 className="text-[0.95rem] font-semibold text-ink">{section.heading}</h2>
          {section.items && (
            <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-ink-2">
              {section.items.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          )}
          {section.paragraphs?.map((p) => (
            <p key={p} className="mt-2 text-sm leading-relaxed text-ink-2">
              {p}
            </p>
          ))}
        </section>
      ))}
      <p className="border-t border-rule pt-4 text-xs text-muted">Notice version {NOTICE_VERSION}</p>
    </div>
  );
}
