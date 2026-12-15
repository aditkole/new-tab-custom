// The small dialog behind a plus: an address and an optional name. It is built from its
// template each time it opens and leaves the page when it closes, so nothing waits hidden.
import { SITE_ERRORS } from "./pinned-sites.js";

export function createSiteDialog(template, translator) {
  // add(address, name) resolves to nothing once the site is added, or to the reason it was not;
  // see SITE_ERRORS. savesBookmark says the site also becomes a bookmark in the browser.
  // Resolves once the dialog has closed.
  function open({ add, savesBookmark }) {
    const dialog = template.content.firstElementChild.cloneNode(true);
    const find = (name) => dialog.querySelector(`[data-part="${name}"]`);
    const address = find("address");
    const error = find("error");
    let adding = false;

    function showError(reason) {
      const key = Object.hasOwn(SITE_ERRORS, reason) ? SITE_ERRORS[reason] : SITE_ERRORS.address;

      error.textContent = translator.text(key);
      address.setAttribute("aria-invalid", "true");
      address.focus();
    }

    find("note").hidden = !savesBookmark;
    translator.apply(dialog);

    address.addEventListener("input", () => {
      error.textContent = "";
      address.removeAttribute("aria-invalid");
    });

    find("cancel").addEventListener("click", () => dialog.close());

    find("form").addEventListener("submit", async (event) => {
      event.preventDefault();

      // A second Enter while the browser saves the bookmark would add it twice.
      if (adding) {
        return;
      }

      adding = true;

      const reason = await add(address.value, find("name").value);

      adding = false;

      if (reason) {
        showError(reason);
      } else {
        dialog.close();
      }
    });

    return new Promise((resolve) => {
      dialog.addEventListener("close", () => {
        dialog.remove();
        resolve();
      });

      document.body.append(dialog);
      dialog.showModal();
    });
  }

  return { open };
}
