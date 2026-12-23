import { Dialog as DialogPrimitive } from "radix-ui";
import { useTranslation } from "react-i18next";
import { type AttachmentDto, attachmentUrl } from "@/api/queries/attachments";
import { Dialog, DialogOverlay, DialogPortal, DialogTitle } from "@/components/ui/dialog";

/** An image full screen on a darkened background; Escape or a click closes it. */
export function ImageLightbox({
  attachment,
  onClose,
}: {
  attachment: AttachmentDto | undefined;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Dialog open={attachment !== undefined} onOpenChange={(open) => !open && onClose()}>
      <DialogPortal>
        <DialogOverlay />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-3 p-4 outline-none"
          onClick={onClose}
        >
          <DialogTitle className="sr-only">{attachment?.filename}</DialogTitle>
          {attachment && (
            <>
              <img
                src={attachmentUrl(attachment.id)}
                alt={attachment.filename}
                className="min-h-0 max-w-full flex-1 object-contain"
              />
              <a
                href={attachmentUrl(attachment.id)}
                target="_blank"
                rel="noopener noreferrer"
                className="rounded-md bg-background px-3 py-1.5 text-sm text-foreground hover:bg-accent"
                onClick={(e) => e.stopPropagation()}
              >
                {t("attachments.openOriginal")}
              </a>
            </>
          )}
        </DialogPrimitive.Content>
      </DialogPortal>
    </Dialog>
  );
}
