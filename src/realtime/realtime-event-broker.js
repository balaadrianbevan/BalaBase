/*
 * BALABASE REALTIME EVENT BROKER
 * In-process, bounded fan-out foundation; not a durable or multi-host bus.
 * FOR THE GLORY OF YAHUAH
 */

import { randomUUID } from "node:crypto";

const DEFAULTS = Object.freeze({
  maxSubscribers: 1000,
  maxSubscribersPerTopic: 100,
  maxPayloadBytes: 64 * 1024,
  maxEventTypeLength: 80
});

export class RealtimeBrokerError extends Error {
  constructor(message, code = "REALTIME_BROKER_ERROR") {
    super(message);
    this.name = "RealtimeBrokerError";
    this.code = code;
  }
}

function freezeJson(value) {
  if (Array.isArray(value)) {
    for (const item of value) freezeJson(item);
  } else if (value && typeof value === "object") {
    for (const item of Object.values(value)) freezeJson(item);
  }
  return Object.freeze(value);
}

export class RealtimeEventBroker {
  constructor(options = {}) {
    this.maxSubscribers = options.maxSubscribers ?? DEFAULTS.maxSubscribers;
    this.maxSubscribersPerTopic = options.maxSubscribersPerTopic ?? DEFAULTS.maxSubscribersPerTopic;
    this.maxPayloadBytes = options.maxPayloadBytes ?? DEFAULTS.maxPayloadBytes;
    this.maxEventTypeLength = options.maxEventTypeLength ?? DEFAULTS.maxEventTypeLength;
    for (const [name, value] of Object.entries({
      maxSubscribers: this.maxSubscribers,
      maxSubscribersPerTopic: this.maxSubscribersPerTopic,
      maxPayloadBytes: this.maxPayloadBytes,
      maxEventTypeLength: this.maxEventTypeLength
    })) {
      if (!Number.isSafeInteger(value) || value < 1) {
        throw new RealtimeBrokerError(`Invalid ${name} limit.`, "INVALID_BROKER_LIMIT");
      }
    }
    this.eventStore = options.eventStore ?? null;
    if (this.eventStore !== null &&
        (typeof this.eventStore.append !== "function" ||
         typeof this.eventStore.listAfter !== "function")) {
      throw new RealtimeBrokerError("Realtime event store must implement append and listAfter.", "INVALID_EVENT_STORE");
    }
    this.sharedEventStore = options.sharedEventStore ?? null;
    if (this.sharedEventStore !== null &&
        (typeof this.sharedEventStore.publish !== "function" ||
         typeof this.sharedEventStore.listAfter !== "function" ||
         typeof this.sharedEventStore.start !== "function")) {
      throw new RealtimeBrokerError("Shared realtime store must implement publish, listAfter and start.", "INVALID_SHARED_EVENT_STORE");
    }
    this.seenEventIds = new Set();
    this.topics = new Map();
    this.subscriberCount = 0;
    this.publishedEvents = 0;
    this.deliveredEvents = 0;
    this.failedDeliveries = 0;
    this.closed = false;
  }

  subscribe({ projectId, topic, listener } = {}) {
    this.assertOpen();
    this.validateKey(projectId, topic);
    if (typeof listener !== "function") {
      throw new RealtimeBrokerError("A realtime listener is required.", "INVALID_LISTENER");
    }
    if (this.subscriberCount >= this.maxSubscribers) {
      throw new RealtimeBrokerError("Realtime subscriber capacity reached.", "SUBSCRIBER_LIMIT");
    }
    const key = this.topicKey(projectId, topic);
    let listeners = this.topics.get(key);
    if (!listeners) {
      listeners = new Set();
      this.topics.set(key, listeners);
    }
    if (listeners.size >= this.maxSubscribersPerTopic) {
      throw new RealtimeBrokerError("Realtime topic subscriber capacity reached.", "TOPIC_SUBSCRIBER_LIMIT");
    }
    const entry = { listener, active: true };
    listeners.add(entry);
    this.subscriberCount++;
    return () => {
      if (!entry.active) return false;
      entry.active = false;
      listeners.delete(entry);
      this.subscriberCount--;
      if (listeners.size === 0) this.topics.delete(key);
      return true;
    };
  }

  publish({ projectId, topic, type = "message", payload, eventId, createdAt } = {}) {
    this.assertOpen();
    this.validateKey(projectId, topic);
    if (typeof type !== "string" || !/^[a-zA-Z][a-zA-Z0-9._-]{0,79}$/.test(type) ||
        type.length > this.maxEventTypeLength) {
      throw new RealtimeBrokerError("Realtime event type is invalid.", "INVALID_EVENT_TYPE");
    }
    if (eventId !== undefined &&
        (typeof eventId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(eventId))) {
      throw new RealtimeBrokerError("Realtime event identifier is invalid.", "INVALID_EVENT_ID");
    }
    if (createdAt !== undefined && (!Number.isSafeInteger(createdAt) || createdAt < 0)) {
      throw new RealtimeBrokerError("Realtime event timestamp is invalid.", "INVALID_EVENT_TIMESTAMP");
    }
    let encoded;
    try {
      encoded = JSON.stringify(payload === undefined ? null : payload);
    } catch {
      throw new RealtimeBrokerError("Realtime payload must be JSON serializable.", "INVALID_EVENT_PAYLOAD");
    }
    if (typeof encoded !== "string") {
      throw new RealtimeBrokerError("Realtime payload must be a JSON value.", "INVALID_EVENT_PAYLOAD");
    }
    if (Buffer.byteLength(encoded, "utf8") > this.maxPayloadBytes) {
      throw new RealtimeBrokerError("Realtime payload exceeds the configured limit.", "EVENT_TOO_LARGE");
    }
    const id = eventId ?? randomUUID();
    if (this.seenEventIds.has(id)) {
      return Object.freeze({ event: Object.freeze({ id, projectId, topic, type, payload: freezeJson(JSON.parse(encoded)), createdAt: createdAt ?? Date.now() }), delivered: 0, failed: 0, duplicate: true });
    }
    const immutablePayload = freezeJson(JSON.parse(encoded));
    const event = Object.freeze({
      id,
      projectId,
      topic,
      type,
      payload: immutablePayload,
      createdAt: createdAt ?? Date.now()
    });
    if (this.eventStore) {
      try { this.eventStore.append(event); }
      catch { throw new RealtimeBrokerError("Realtime event could not be persisted.", "EVENT_PERSISTENCE_FAILED"); }
    }
    this.seenEventIds.add(id);
    if (this.seenEventIds.size > 10000) this.seenEventIds.delete(this.seenEventIds.values().next().value);
    this.publishedEvents++;
    const listeners = this.topics.get(this.topicKey(projectId, topic));
    let delivered = 0;
    let failed = 0;
    for (const entry of listeners ? [...listeners] : []) {
      if (!entry.active) continue;
      try {
        const delivery = entry.listener(event);
        delivered++;
        if (delivery && typeof delivery.then === "function") {
          Promise.resolve(delivery).catch(() => { this.failedDeliveries++; });
        }
      } catch {
        failed++;
      }
    }
    this.deliveredEvents += delivered;
    this.failedDeliveries += failed;
    return Object.freeze({ event, delivered, failed });
  }

  async publishAsync({ projectId, topic, type = "message", payload } = {}) {
    this.assertOpen();
    this.validateKey(projectId, topic);
    if (typeof type !== "string" || !/^[a-zA-Z][a-zA-Z0-9._-]{0,79}$/.test(type) ||
        type.length > this.maxEventTypeLength) {
      throw new RealtimeBrokerError("Realtime event type is invalid.", "INVALID_EVENT_TYPE");
    }
    if (!this.sharedEventStore) return this.publish({ projectId, topic, type, payload });
    let encoded;
    try { encoded = JSON.stringify(payload === undefined ? null : payload); }
    catch { throw new RealtimeBrokerError("Realtime payload must be JSON serializable.", "INVALID_EVENT_PAYLOAD"); }
    if (typeof encoded !== "string") {
      throw new RealtimeBrokerError("Realtime payload must be a JSON value.", "INVALID_EVENT_PAYLOAD");
    }
    if (Buffer.byteLength(encoded, "utf8") > this.maxPayloadBytes) {
      throw new RealtimeBrokerError("Realtime payload exceeds the configured limit.", "EVENT_TOO_LARGE");
    }
    const event = Object.freeze({
      id: randomUUID(), projectId, topic, type,
      payload: freezeJson(JSON.parse(encoded)),
      createdAt: Date.now()
    });
    await this.sharedEventStore.publish(event);
    return this.publish({ ...event, eventId: event.id });
  }

  receiveSharedEvent(event) {
    this.assertOpen();
    if (!event || typeof event !== "object") {
      throw new RealtimeBrokerError("Shared realtime event is invalid.", "INVALID_SHARED_EVENT");
    }
    return this.publish({
      projectId: event.projectId,
      topic: event.topic,
      type: event.type,
      payload: event.payload,
      eventId: event.id,
      createdAt: event.createdAt
    });
  }

  replay({ projectId, topic, afterEventId = null, limit = 500 } = {}) {
    this.assertOpen();
    this.validateKey(projectId, topic);
    if (afterEventId !== null &&
        (typeof afterEventId !== "string" || !/^[0-9a-f-]{36}$/i.test(afterEventId))) {
      throw new RealtimeBrokerError("Realtime replay cursor is invalid.", "INVALID_REPLAY_CURSOR");
    }
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000) {
      throw new RealtimeBrokerError("Realtime replay limit is invalid.", "INVALID_REPLAY_LIMIT");
    }
    if (!this.eventStore) return [];
    try {
      return this.eventStore.listAfter({ projectId, topic, afterEventId, limit }).map(event =>
        Object.freeze({ ...event, payload: freezeJson(event.payload) })
      );
    } catch (error) {
      if (error?.code === "REPLAY_CURSOR_NOT_FOUND") {
        throw new RealtimeBrokerError("Realtime replay cursor is no longer available.", "REPLAY_CURSOR_NOT_FOUND");
      }
      throw new RealtimeBrokerError("Realtime event replay is unavailable.", "REPLAY_UNAVAILABLE");
    }
  }

  async replayAsync({ projectId, topic, afterEventId = null, limit = 500 } = {}) {
    this.assertOpen();
    this.validateKey(projectId, topic);
    if (!this.sharedEventStore) return this.replay({ projectId, topic, afterEventId, limit });
    if (afterEventId !== null &&
        (typeof afterEventId !== "string" || !/^[0-9a-f-]{36}$/i.test(afterEventId))) {
      throw new RealtimeBrokerError("Realtime replay cursor is invalid.", "INVALID_REPLAY_CURSOR");
    }
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000) {
      throw new RealtimeBrokerError("Realtime replay limit is invalid.", "INVALID_REPLAY_LIMIT");
    }
    try {
      return (await this.sharedEventStore.listAfter({ projectId, topic, afterEventId, limit })).map(event =>
        Object.freeze({ ...event, payload: freezeJson(event.payload) })
      );
    } catch (error) {
      if (error?.code === "REPLAY_CURSOR_NOT_FOUND") {
        throw new RealtimeBrokerError("Realtime replay cursor is no longer available.", "REPLAY_CURSOR_NOT_FOUND");
      }
      throw new RealtimeBrokerError("Realtime event replay is unavailable.", "REPLAY_UNAVAILABLE");
    }
  }

  getStats() {
    let sharedListening = this.sharedEventStore !== null;
    try {
      const sharedStats = this.sharedEventStore?.getStats?.();
      if (sharedStats && typeof sharedStats.listening === "boolean") {
        sharedListening = sharedStats.listening;
      }
    } catch {
      sharedListening = false;
    }
    return Object.freeze({
      closed: this.closed,
      topics: this.topics.size,
      subscribers: this.subscriberCount,
      publishedEvents: this.publishedEvents,
      deliveredEvents: this.deliveredEvents,
      failedDeliveries: this.failedDeliveries,
      durableReplayEnabled: this.sharedEventStore !== null || this.eventStore !== null,
      ...(this.sharedEventStore ? { multiInstance: sharedListening } : {})
    });
  }

  close() {
    if (this.closed) return false;
    this.closed = true;
    for (const listeners of this.topics.values()) {
      for (const entry of listeners) entry.active = false;
    }
    this.topics.clear();
    this.subscriberCount = 0;
    return true;
  }

  assertOpen() {
    if (this.closed) throw new RealtimeBrokerError("Realtime broker is closed.", "BROKER_CLOSED");
  }

  validateKey(projectId, topic) {
    if (typeof projectId !== "string" || !projectId.trim() || projectId.length > 128 ||
        typeof topic !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(topic)) {
      throw new RealtimeBrokerError("Invalid realtime project or topic.", "INVALID_REALTIME_KEY");
    }
  }

  topicKey(projectId, topic) {
    return JSON.stringify([projectId, topic]);
  }
}
