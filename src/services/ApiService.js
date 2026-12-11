import { describeError } from '../lib/redact';

const API_RETRY_ATTEMPTS = 3;
const API_TIMEOUT = 10000; // 10 seconds
const API_RETRY_DELAY = 1000; // 1 second

const delay = (ms) => new Promise(resolve => setTimeout(resolve, ms));

export default class ApiService {
  static async makeRequest(config, retryCount = 0) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), API_TIMEOUT);
    try {
      const { method = 'get', url, data, headers } = config || {};

      const fetchOptions = {
        method: method.toUpperCase(),
        headers: headers ? { ...headers } : undefined,
        signal: controller.signal,
      };

      const lowerMethod = method.toLowerCase();
      if (data !== undefined && lowerMethod !== 'get' && lowerMethod !== 'head') {
        if (!fetchOptions.headers) fetchOptions.headers = {};

        const hasContentTypeHeader = Object.keys(fetchOptions.headers)
          .some((h) => h.toLowerCase() === 'content-type');

        fetchOptions.body = typeof data === 'string' ? data : JSON.stringify(data);
        if (!hasContentTypeHeader && typeof fetchOptions.body === 'string') {
          fetchOptions.headers['Content-Type'] = 'application/json';
        }
      }

      const res = await fetch(url, fetchOptions);

      if (!res.ok) {
        let responseText = '';
        try {
          responseText = await res.text();
        } catch (_) {}

        let parsed;
        try {
          parsed = responseText ? JSON.parse(responseText) : undefined;
        } catch (_) {
          parsed = responseText;
        }

        const httpError = new Error(`HTTP error ${res.status}`);
        httpError.response = {
          status: res.status,
          statusText: res.statusText,
          data: parsed,
        };
        throw httpError;
      }

      const contentType = res.headers.get('content-type') || '';
      let responseData;
      if (contentType.includes('application/json')) {
        responseData = await res.json();
      } else {
        let text = '';
        try {
          text = await res.text();
        } catch (_) {}
        try {
          responseData = text ? JSON.parse(text) : undefined;
        } catch (_) {
          responseData = text;
        }
      }

      return responseData;
    } catch (error) {
      // Normalize timeout errors
      if (error && (error.name === 'AbortError')) {
        error.code = 'ECONNABORTED';
      }

      if (error.code === 'ECONNABORTED') {
        throw new Error('Request timeout');
      }

      // Retry on common transient network errors
      const transientMatches = [
        'getaddrinfo',
        'ENOTFOUND',
        'ECONNREFUSED',
        'ETIMEDOUT',
      ];

      const message = (error && error.message) ? error.message : '';
      const causeCode = (error && error.cause && error.cause.code) ? error.cause.code : '';

      const isTransient = transientMatches.some((s) => message.includes(s)) ||
        transientMatches.includes(causeCode) ||
        error.code === 'ECONNABORTED';

      if (retryCount < API_RETRY_ATTEMPTS && isTransient) {
        await delay(API_RETRY_DELAY * (retryCount + 1));
        return this.makeRequest(config, retryCount + 1);
      }

      throw error;
    } finally {
      clearTimeout(timeoutId);
    }
  }

  static async reportDevice(baseUrl, token, data) {
    try {
      await this.makeRequest({
        method: 'post',
        url: `${baseUrl}/drsprinto/api/v1/reportDevice`,
        data: { data },
        headers: {
          Authorization: `Bearer ${token}`,
          "User-Agent": process.env.USER_AGENT,
        }
      });
    
      return true;
    } catch (err) {
      log.error("services-->api:reportDevice", {
        err: describeError(err),
        baseUrl,
        retryCount: err.retryCount
      });
      throw err;
    }
  }

  static async getPolicy(baseUrl, token) {
    try {
      const response = await this.makeRequest({
        method: 'get',
        url: `${baseUrl}/drsprinto/api/v1/policyConfigurationWithDynamicOS`,
        headers: {
          Authorization: `Bearer ${token}`,
          "User-Agent": process.env.USER_AGENT,
        }
      });

      // `settings` holds what Sprinto wants the AI sensor to do on this device.
      return { policy: response.policy, settings: response.settings };
    } catch (err) {
      log.error("services-->api:getPolicy", {
        err: describeError(err),
        baseUrl,
        retryCount: err.retryCount
      });
      throw err;
    }
  }

  // The apps on this device by name only: Sprinto decides which ones are AI.
  static async reportDiscoveredVendors(baseUrl, token, discoveredVendors) {
    try {
      await this.makeRequest({
        method: 'post',
        url: `${baseUrl}/drsprinto/api/v1/reportDiscoveredVendors`,
        data: { data: { discoveredVendors } },
        headers: {
          Authorization: `Bearer ${token}`,
          "User-Agent": process.env.USER_AGENT,
        }
      });

      log.info("services-->api:reportDiscoveredVendors", { baseUrl, count: discoveredVendors.length });
      return true;
    } catch (err) {
      log.error("services-->api:reportDiscoveredVendors", {
        err: describeError(err),
        baseUrl,
        retryCount: err.retryCount
      });
      throw err;
    }
  }

  // The org's signed Trust Cortex set, the same token the browser extension gets, for the AI sensor to mask prompts with.
  static async getCortexDetectorSetToken(baseUrl, token) {
    try {
      const response = await this.makeRequest({
        method: 'get',
        url: `${baseUrl}/drsprinto/api/v1/cortexDetectorSet`,
        headers: {
          Authorization: `Bearer ${token}`,
          "User-Agent": process.env.USER_AGENT,
        }
      });
      return response.token || null;
    } catch (err) {
      log.error("services-->api:getCortexDetectorSetToken", {
        err: describeError(err),
        baseUrl,
        retryCount: err.retryCount
      });
      throw err;
    }
  }

  // The org's signed Trust Cortex settings with what the AI sensor needs on a desktop: each AI app's site, and the apps
  // whose prompt box it may read.
  static async getCortexSettings(baseUrl, token) {
    try {
      const response = await this.makeRequest({
        method: 'get',
        url: `${baseUrl}/drsprinto/api/v1/cortexSettings`,
        headers: {
          Authorization: `Bearer ${token}`,
          "User-Agent": process.env.USER_AGENT,
        }
      });
      return { settingsToken: response.token || null, apps: response.apps || [], promptApps: response.promptApps || [] };
    } catch (err) {
      log.error("services-->api:getCortexSettings", {
        err: describeError(err),
        baseUrl,
        retryCount: err.retryCount
      });
      throw err;
    }
  }

  // What the org's policies did on this device: the apps the AI sensor stopped and the prompts sent from the apps it
  // reads. Only counts are logged here, never a prompt.
  static async reportCortexEvents(baseUrl, token, { appBlocks, prompts }) {
    try {
      await this.makeRequest({
        method: 'post',
        url: `${baseUrl}/drsprinto/api/v1/reportCortexEvents`,
        data: { data: { appBlocks, prompts } },
        headers: {
          Authorization: `Bearer ${token}`,
          "User-Agent": process.env.USER_AGENT,
        }
      });

      log.info("services-->api:reportCortexEvents", { baseUrl, appBlocks: appBlocks.length, prompts: prompts.length });
      return true;
    } catch (err) {
      log.error("services-->api:reportCortexEvents", {
        err: describeError(err),
        baseUrl,
        retryCount: err.retryCount
      });
      throw err;
    }
  }

  // Only the fields of the AI sensor's report that Sprinto keeps: collectFromSensor drops the rest on the device.
  static async reportAiInventory(baseUrl, token, aiInventory) {
    try {
      await this.makeRequest({
        method: 'post',
        url: `${baseUrl}/drsprinto/api/v1/reportAiInventory`,
        data: { data: { aiInventory } },
        headers: {
          Authorization: `Bearer ${token}`,
          "User-Agent": process.env.USER_AGENT,
        }
      });

      log.info("services-->api:reportAiInventory", { baseUrl });
      return true;
    } catch (err) {
      log.error("services-->api:reportAiInventory", {
        err: describeError(err),
        baseUrl,
        retryCount: err.retryCount
      });
      throw err;
    }
  }
}
