      (() => {
        const API_BASE = window.ACCESSORY_API_BASE || "https://crmkarrer.com.br";
        const intakePath = "/api/accessory/intake";
        const dropzone = document.getElementById("dropzone");
        const filesInput = document.getElementById("files");
        const fileList = document.getElementById("file-list");
        const selectionMeta = document.getElementById("selection-meta");
        const sendButton = document.getElementById("send");
        const status = document.getElementById("status");
        const MAX_FILES = 20;
        const MAX_FILE_BYTES = 95 * 1024 * 1024;
        const MAX_TOTAL = 200 * 1024 * 1024;
        let activeLinkId = "";
        let selectedFiles = [];

        function setStatus(message, tone) {
          status.textContent = message;
          status.className = `status ${tone || ""}`;
        }
        function formatBytes(bytes) {
          if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
          return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
        }
        function renderFiles() {
          fileList.replaceChildren();
          fileList.classList.toggle("hidden", selectedFiles.length === 0);
          sendButton.disabled = selectedFiles.length === 0;
          const total = selectedFiles.reduce((sum, file) => sum + file.size, 0);
          selectionMeta.textContent = selectedFiles.length ? `${selectedFiles.length} arquivo(s) · ${formatBytes(total)}` : "";
          selectedFiles.forEach((file, index) => {
            const item = document.createElement("li");
            const type = document.createElement("span");
            const name = document.createElement("span");
            const size = document.createElement("span");
            const remove = document.createElement("button");
            type.className = "file-type";
            type.textContent = file.type === "application/pdf" ? "PDF" : "IMG";
            name.className = "file-name";
            name.textContent = file.name;
            size.className = "file-size";
            size.textContent = formatBytes(file.size);
            remove.className = "file-remove";
            remove.type = "button";
            remove.setAttribute("aria-label", `Remover ${file.name}`);
            remove.textContent = "×";
            remove.addEventListener("click", () => { selectedFiles.splice(index, 1); renderFiles(); });
            item.append(type, name, size, remove);
            fileList.append(item);
          });
        }
        function setSelectedFiles(fileCollection) {
          const files = [...fileCollection];
          const total = files.reduce((sum, file) => sum + file.size, 0);
          const oversized = files.find((file) => file.size > MAX_FILE_BYTES);
          if (files.length > MAX_FILES) { selectedFiles = []; filesInput.value = ""; setStatus(`Selecione no máximo ${MAX_FILES} arquivos.`, "error"); }
          else if (oversized) { selectedFiles = []; filesInput.value = ""; setStatus(`Cada arquivo deve ter no máximo ${MAX_FILE_BYTES / 1024 / 1024} MB. "${oversized.name}" tem ${(oversized.size / 1024 / 1024).toFixed(1)} MB.`, "error"); }
          else if (total > MAX_TOTAL) { selectedFiles = []; filesInput.value = ""; setStatus(`O envio não pode ultrapassar ${MAX_TOTAL / 1024 / 1024} MB.`, "error"); }
          else { selectedFiles = files; setStatus(files.length ? "Arquivos prontos para envio." : ""); }
          renderFiles();
        }
        async function verifyLink() {
          try {
            const response = await fetch(`${API_BASE}${intakePath}`);
            if (!response.ok) {
              const body = await response.json().catch(() => ({}));
              throw new Error(body.error || "O recebimento está fechado pela equipe Karrer.");
            }
            const intake = await response.json().catch(() => ({}));
            activeLinkId = intake.linkId || "";
            filesInput.disabled = false;
            return true;
          } catch (error) {
            setStatus(error instanceof Error ? error.message : "Não foi possível consultar o recebimento.", "error");
            filesInput.disabled = true;
            return false;
          }
        }
        filesInput.addEventListener("change", () => setSelectedFiles(filesInput.files));
        ["dragenter", "dragover"].forEach((eventName) => dropzone.addEventListener(eventName, (event) => { event.preventDefault(); dropzone.classList.add("is-dragging"); }));
        ["dragleave", "drop"].forEach((eventName) => dropzone.addEventListener(eventName, (event) => { event.preventDefault(); dropzone.classList.remove("is-dragging"); }));
        dropzone.addEventListener("drop", (event) => setSelectedFiles(event.dataTransfer.files));
        sendButton.addEventListener("click", async () => {
          if (!await verifyLink()) return;
          sendButton.disabled = true;
          setStatus("Preparando o envio...");
          try {
            const keyName = `karrer-accessory-submission:${activeLinkId || "open"}`;
            const idempotencyKey = sessionStorage.getItem(keyName) || crypto.randomUUID();
            sessionStorage.setItem(keyName, idempotencyKey);
            const submissionResponse = await fetch(`${API_BASE}${intakePath}/submissions`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ idempotencyKey }) });
            if (!submissionResponse.ok) throw new Error("Não foi possível iniciar o envio.");
            const submission = (await submissionResponse.json()).submission;
            for (let index = 0; index < selectedFiles.length; index += 1) {
              const file = selectedFiles[index];
              const form = new FormData();
              form.set("submissionId", submission.id);
              form.set("file", file, file.name);
              const response = await fetch(`${API_BASE}${intakePath}/files`, { method: "POST", body: form });
              if (!response.ok) { const body = await response.json().catch(() => ({})); throw new Error(body.error || `Falha ao enviar ${file.name}.`); }
              setStatus(`Enviando arquivo ${index + 1} de ${selectedFiles.length}...`);
            }
            setStatus("Documentação enviada com sucesso. A equipe fará a conferência.", "success");
            filesInput.value = "";
            selectedFiles = [];
            renderFiles();
          } catch (error) {
            setStatus(error instanceof Error ? error.message : "Não foi possível concluir o envio.", "error");
            sendButton.disabled = selectedFiles.length === 0;
          }
        });
        void verifyLink();
      })();
