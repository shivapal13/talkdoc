const API_BASE = (
  import.meta.env.VITE_API_BASE_URL || "/api/v1"
).replace(/\/$/, "");

let refreshInFlight = null;

function getStoredToken(key) {
  for (const tokenKey of [
    "talkdoc_access_token",
    "talkdoc_refresh_token",
  ]) {
    const sessionToken = sessionStorage.getItem(tokenKey);
    const legacyToken = localStorage.getItem(tokenKey);
    if (!sessionToken && legacyToken) {
      sessionStorage.setItem(tokenKey, legacyToken);
    }
    localStorage.removeItem(tokenKey);
  }

  localStorage.removeItem("talkdoc_user");
  return sessionStorage.getItem(key);
}

export function getAccessToken() {
  return getStoredToken("talkdoc_access_token");
}

function getRefreshToken() {
  return getStoredToken("talkdoc_refresh_token");
}

export function setTokens(accessToken, refreshToken) {
  if (accessToken) sessionStorage.setItem("talkdoc_access_token", accessToken);
  if (refreshToken) sessionStorage.setItem("talkdoc_refresh_token", refreshToken);
  localStorage.removeItem("talkdoc_access_token");
  localStorage.removeItem("talkdoc_refresh_token");
  localStorage.removeItem("talkdoc_user");
}

export function clearTokens() {
  sessionStorage.removeItem("talkdoc_access_token");
  sessionStorage.removeItem("talkdoc_refresh_token");
  localStorage.removeItem("talkdoc_access_token");
  localStorage.removeItem("talkdoc_refresh_token");
  localStorage.removeItem("talkdoc_user");
}

function handleUnauthorized(endpoint) {
  if (endpoint === "/auth/login" || endpoint === "/auth/signup") return;
  if (endpoint === "/auth/logout") return;
  clearTokens();
  window.dispatchEvent(new Event("auth:unauthorized"));
}

async function getErrorMessage(response, fallback) {
  try {
    const body = await response.json();
    return body.detail || body.message || fallback;
  } catch {
    return fallback;
  }
}

async function refreshAccessToken() {
  const refreshToken = getRefreshToken();
  if (!refreshToken) return null;

  if (!refreshInFlight) {
    refreshInFlight = (async () => {
      try {
        const res = await fetch(`${API_BASE}/auth/refresh`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ refresh_token: refreshToken }),
        });
        if (!res.ok) return null;
        const data = await res.json();
        if (!data?.access_token) return null;
        setTokens(data.access_token, data.refresh_token);
        return data.access_token;
      } catch {
        return null;
      } finally {
        refreshInFlight = null;
      }
    })();
  }

  return refreshInFlight;
}

async function fetchWithAuthRetry(endpoint, buildFetchOptions) {
  const canRefresh =
    endpoint !== "/auth/login" &&
    endpoint !== "/auth/signup" &&
    endpoint !== "/auth/refresh" &&
    endpoint !== "/auth/logout";

  let response = await fetch(`${API_BASE}${endpoint}`, buildFetchOptions(getAccessToken()));

  if (response.status === 401 && canRefresh) {
    const nextToken = await refreshAccessToken();
    if (nextToken) {
      response = await fetch(`${API_BASE}${endpoint}`, buildFetchOptions(nextToken));
    }
  }

  return response;
}

async function request(endpoint, options = {}) {
  const buildOptions = (token) => {
    const headers = { ...(options.headers || {}) };
    if (token && (!headers.Authorization || headers.Authorization.startsWith("Bearer "))) {
      headers.Authorization = `Bearer ${token}`;
    }
    if (!(options.body instanceof FormData) && !headers["Content-Type"]) {
      headers["Content-Type"] = "application/json";
    }
    return { ...options, headers };
  };

  const response = await fetchWithAuthRetry(endpoint, buildOptions);

  if (response.status === 401) {
    handleUnauthorized(endpoint);
    throw new Error(
      endpoint === "/auth/login" || endpoint === "/auth/signup"
        ? await getErrorMessage(response, "Authentication failed.")
        : "Session expired. Please log in again."
    );
  }

  if (!response.ok) {
    throw new Error(
      await getErrorMessage(response, `Server returned ${response.status}`)
    );
  }

  if (response.status === 204) return null;
  return response.json();
}

export const api = {
  async signup(data) {
    const res = await request("/auth/signup", {
      method: "POST",
      body: JSON.stringify(data),
    });
    setTokens(res.access_token, res.refresh_token);
    return res.user || (await this.getMe());
  },

  async login(email, password) {
    const data = await request("/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    });
    setTokens(data.access_token, data.refresh_token);
    return data.user || (await this.getMe());
  },

  async getMe() {
    return request("/auth/me");
  },

  async logout() {
    const refreshToken = getRefreshToken();
    clearTokens();
    if (!refreshToken) return;

    try {
      await request("/auth/logout", {
        method: "POST",
        body: JSON.stringify({ refresh_token: refreshToken }),
      });
    } catch (error) {
      if (!error.message.includes("Session expired")) throw error;
    }
  },

  async getDocuments() {
    return request("/documents/");
  },

  async getDocument(docId, { signal } = {}) {
    return request(`/documents/${docId}`, { signal });
  },

  async requestUploadUrl({ filename, fileSize, contentHash, contentType }, { signal } = {}) {
    return request("/documents/upload-url", {
      method: "POST",
      body: JSON.stringify({
        filename,
        file_size: fileSize,
        content_hash: contentHash,
        content_type: contentType || undefined,
      }),
      signal,
    });
  },

  async uploadFileToS3(uploadUrl, file, contentType, { signal } = {}) {
    const response = await fetch(uploadUrl, {
      method: "PUT",
      headers: {
        "Content-Type": contentType,
      },
      body: file,
      signal,
    });
    if (!response.ok) {
      throw new Error(`Direct upload to storage failed (status ${response.status}).`);
    }
  },

  async confirmUpload(uploadToken, { signal } = {}) {
    return request("/documents/confirm", {
      method: "POST",
      body: JSON.stringify({ upload_token: uploadToken }),
      signal,
    });
  },

  async getDocumentFileUrl(docId, { signal } = {}) {
    return request(`/documents/${docId}/file-url`, { signal });
  },

  async deleteDocument(docId) {
    return request(`/documents/${docId}`, {
      method: "DELETE",
    });
  },

  async getChatHistory(docId, { signal } = {}) {
    return request(`/documents/${docId}/chat`, { signal });
  },

  async resetChatHistory(docId) {
    return request(`/documents/${docId}/chat`, {
      method: "DELETE",
    });
  },

  async queryDocumentStream(
    docId,
    question,
    { onMetadata, onToken, onDone, onError, topK = 5, sessionId = null, signal } = {}
  ) {
    const bodyPayload = { question, top_k: topK };
    if (sessionId) bodyPayload.session_id = sessionId;

    const endpoint = `/documents/${docId}/query/stream`;
    const response = await fetchWithAuthRetry(endpoint, (token) => {
      const headers = { "Content-Type": "application/json" };
      if (token) headers.Authorization = `Bearer ${token}`;
      return {
        method: "POST",
        headers,
        body: JSON.stringify(bodyPayload),
        signal,
      };
    });

    if (response.status === 401) {
      handleUnauthorized(endpoint);
      throw new Error("Session expired. Please log in again.");
    }

    if (!response.ok) {
      throw new Error(
        await getErrorMessage(
          response,
          `Server returned ${response.status}`
        )
      );
    }
    if (!response.body) {
      throw new Error("The server did not provide a response stream.");
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder("utf-8");
    let buffer = "";
    let eventData = [];
    let completed = false;

    const dispatchEvent = () => {
      if (!eventData.length) return;
      const payload = eventData.join("\n");
      eventData = [];
      let event;
      try {
        event = JSON.parse(payload);
      } catch {
        throw new Error("The server sent an invalid response event.");
      }

      if (event.type === "metadata") onMetadata?.(event);
      else if (event.type === "token") onToken?.(event.content);
      else if (event.type === "done") {
        completed = true;
        onDone?.(event);
      } else if (event.type === "error") {
        const error = new Error(event.message || "The response failed.");
        onError?.(error);
        throw error;
      }
    };

    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() || "";

        for (const line of lines) {
          if (line === "") dispatchEvent();
          else if (line.startsWith("data:")) {
            eventData.push(line.slice(5).trimStart());
          }
        }
      }

      buffer += decoder.decode();
      if (buffer.startsWith("data:")) eventData.push(buffer.slice(5).trimStart());
      dispatchEvent();
      if (!completed && !signal?.aborted) {
        throw new Error("The response stream ended before completion.");
      }
    } finally {
      reader.releaseLock();
    }
  },

  async downloadDocumentBlob(docId, { signal } = {}) {
    const fileMeta = await this.getDocumentFileUrl(docId, { signal });
    const response = await fetch(fileMeta.url, { signal });
    if (!response.ok) {
      throw new Error(`Storage returned ${response.status} while loading the document.`);
    }
    return response.blob();
  },
};
