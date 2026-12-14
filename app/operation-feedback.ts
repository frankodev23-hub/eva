export function confirmOperation(title: string, detail: string, acceptLabel?: string): Promise<boolean> {
  const english = document.documentElement.lang === "en";
  const dialog = document.createElement("dialog");
  dialog.className = "eva-profile-dialog eva-operation-confirmation";
  dialog.setAttribute("aria-label", title);
  const heading = document.createElement("h2");
  heading.textContent = title;
  const description = document.createElement("p");
  description.textContent = detail;
  const footer = document.createElement("footer");
  const cancel = document.createElement("button");
  cancel.className = "secondary";
  cancel.type = "button";
  cancel.textContent = english ? "Cancel" : "Cancelar";
  cancel.autofocus = true;
  const accept = document.createElement("button");
  accept.type = "button";
  accept.textContent = acceptLabel ?? (english ? "Confirm" : "Confirmar");
  footer.append(cancel, accept);
  dialog.append(heading, description, footer);
  document.body.append(dialog);
  return new Promise((resolve) => {
    cancel.onclick = () => dialog.close();
    accept.onclick = () => dialog.close("accept");
    dialog.addEventListener("close", () => {
      const accepted = dialog.returnValue === "accept";
      dialog.remove();
      resolve(accepted);
    }, { once: true });
    dialog.showModal();
  });
}

export function showOperationNotice(text: string) {
  const notice = document.createElement("p");
  notice.className = "eva-operation-toast executive-toast";
  notice.setAttribute("role", "status");
  document.body.append(notice);
  requestAnimationFrame(() => { notice.textContent = text; });
  window.setTimeout(() => notice.remove(), 4500);
}

export function operationSaved(element: HTMLElement | null) {
  element?.dispatchEvent(new Event("eva-operation-saved", { bubbles: true }));
}
