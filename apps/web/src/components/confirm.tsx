/** A change that cannot be taken back asks first. */

import type { ReactNode } from "react";
import { Dialog, DialogTrigger, Heading, Modal, ModalOverlay } from "react-aria-components";
import { Button } from "@/components/base/buttons/button";

export function Confirm({ trigger, title, children, action, onConfirm }: { trigger: ReactNode; title: string; children: ReactNode; action: string; onConfirm: () => void }) {
  return (
    <DialogTrigger>
      {trigger}
      <ModalOverlay isDismissable className="fixed inset-0 z-50 flex items-center justify-center bg-overlay/60 p-4">
        <Modal className="w-full max-w-md rounded-xl bg-primary p-6 shadow-xl outline-hidden">
          <Dialog role="alertdialog" className="flex flex-col gap-4 outline-hidden">
            {({ close }) => (
              <>
                <Heading slot="title" className="text-lg font-semibold text-primary">{title}</Heading>
                <div className="text-sm text-tertiary">{children}</div>
                <div className="flex justify-end gap-3">
                  <Button color="secondary" onPress={close}>Cancel</Button>
                  <Button
                    color="primary-destructive"
                    onPress={() => {
                      onConfirm();
                      close();
                    }}
                  >
                    {action}
                  </Button>
                </div>
              </>
            )}
          </Dialog>
        </Modal>
      </ModalOverlay>
    </DialogTrigger>
  );
}
