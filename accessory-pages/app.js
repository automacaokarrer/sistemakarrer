      (() => {
        const API_BASE = window.ACCESSORY_API_BASE || "https://crmkarrer.com.br";
        const intakePath = "/api/accessory/intake";

        // ---------------------------------------------------------------- preparo das paginas
        // O agente que le os documentos roda numa sandbox que NAO alcanca o crmkarrer.com.br, entao ele nao pode
        // baixar o PDF: o texto e a imagem de cada pagina precisam chegar ja prontos. Quem prepara e este
        // navegador, igual ao que o CRM ja faz nos agentes de Inicial e Contestacao. O pdf.js e servido do proprio
        // dominio (pasta vendor), sem chamada a terceiros com documento de cliente.
        const TARGET_WIDTH = 1500;
        const MAX_IMAGE_BYTES = 1900000;
        let pdfjsLib = null;

        async function loadPdfjs() {
          if (pdfjsLib) return pdfjsLib;
          pdfjsLib = await import("/vendor/pdf.min.mjs");
          pdfjsLib.GlobalWorkerOptions.workerSrc = "/vendor/pdf.worker.min.mjs";
          return pdfjsLib;
        }

        function canvasToJpeg(canvas) {
          return new Promise((resolve) => {
            canvas.toBlob((first) => {
              if (first && first.size <= MAX_IMAGE_BYTES) return resolve(first);
              canvas.toBlob((second) => resolve(second), "image/jpeg", 0.6);
            }, "image/jpeg", 0.8);
          });
        }

        /** Prepara e envia as paginas de um PDF. Melhor esforco: falha aqui nao derruba o envio do arquivo. */
        async function prepararPaginas(file, fileId, rotulo) {
          if (file.type !== "application/pdf") return;
          let pdf = null;
          try {
            const lib = await loadPdfjs();
            const task = lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
            pdf = await task.promise;
            for (let number = 1; number <= pdf.numPages; number += 1) {
              setStatus(rotulo + " — preparando pagina " + number + " de " + pdf.numPages + "...");
              const page = await pdf.getPage(number);
              const content = await page.getTextContent();
              const text = content.items.map((item) => ("str" in item ? item.str + (item.hasEOL ? "\n" : " ") : "")).join("").replace(/[ \t]+/g, " ").trim();
              const base = page.getViewport({ scale: 1 });
              const viewport = page.getViewport({ scale: Math.min(2.5, TARGET_WIDTH / base.width) });
              const canvas = document.createElement("canvas");
              canvas.width = Math.ceil(viewport.width);
              canvas.height = Math.ceil(viewport.height);
              const context = canvas.getContext("2d");
              await page.render({ canvasContext: context, viewport: viewport, canvas: canvas }).promise;
              const image = await canvasToJpeg(canvas);
              const form = new FormData();
              form.set("fileId", fileId);
              form.set("pageNumber", String(number));
              form.set("totalPages", String(pdf.numPages));
              form.set("text", text);
              if (image) form.set("image", image, "p" + number + ".jpg");
              await fetch(API_BASE + intakePath + "/pages", { method: "POST", body: form });
              canvas.width = 0; canvas.height = 0;
            }
          } catch (reason) {
            // O documento ja esta salvo no sistema e vai para o Drive de qualquer forma; so a leitura automatica fica pendente.
            console.warn("Nao foi possivel preparar as paginas de " + file.name, reason);
          } finally {
            if (pdf) { try { await pdf.destroy(); } catch (_) { /* nada a fazer */ } }
          }
        }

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
              // Arquivo salvo. Agora prepara as paginas para a leitura automatica (nao bloqueia o envio se falhar).
              const enviado = await response.json().catch(() => ({}));
              if (enviado && enviado.file && enviado.file.id && !enviado.deduplicated) {
                await prepararPaginas(file, enviado.file.id, `Arquivo ${index + 1} de ${selectedFiles.length}`);
              }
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
