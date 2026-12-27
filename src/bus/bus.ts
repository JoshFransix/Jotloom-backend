import { Injectable, Logger, OnApplicationShutdown } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Redis } from 'ioredis';
import { Env } from '../config/env';

export interface BusMessage {
  type: string;
  [key: string]: unknown;
}
type Listener = (message: BusMessage) => void;

/**
 * Passes messages to everyone listening to a topic. With Redis that includes
 * the other instances of the server, without it only this one.
 *
 * Messages can get lost when Redis restarts. Listeners then receive `resync`.
 */
@Injectable()
export class Bus implements OnApplicationShutdown {
  private readonly logger = new Logger(Bus.name);
  private readonly listeners = new Map<string, Set<Listener>>();
  private readonly publisher?: Redis;
  private readonly subscriber?: Redis;

  constructor(config: ConfigService<Env, true>) {
    const url = config.get('REDIS_URL', { infer: true });
    if (!url) return;
    this.publisher = this.connect(url);
    this.subscriber = this.connect(url);
    this.subscriber.on('message', (topic: string, message: string) =>
      this.deliver(topic, JSON.parse(message) as BusMessage),
    );
    let wasReady = false;
    this.subscriber.on('ready', () => {
      if (wasReady) this.announceGap();
      wasReady = true;
    });
  }

  /** Never throws. Whoever misses a message still gets it by syncing. */
  publish(topic: string, message: BusMessage) {
    if (!this.publisher) return this.deliver(topic, message);
    this.publisher
      .publish(topic, JSON.stringify(message))
      .catch((error: Error) =>
        this.logger.warn(`Could not publish: ${error.message}`),
      );
  }

  /** Resolves once messages are sure to arrive. */
  async subscribe(topic: string, listener: Listener) {
    const existing = this.listeners.get(topic);
    const group = existing ?? new Set();
    group.add(listener);
    if (!existing) this.listeners.set(topic, group);

    const stop = () => {
      group.delete(listener);
      if (group.size > 0 || this.listeners.get(topic) !== group) return;
      this.listeners.delete(topic);
      this.subscriber?.unsubscribe(topic).catch(() => {});
    };
    try {
      await this.subscriber?.subscribe(topic);
    } catch (error) {
      stop();
      throw error;
    }
    return stop;
  }

  onApplicationShutdown() {
    this.publisher?.disconnect();
    this.subscriber?.disconnect();
  }

  private connect(url: string) {
    const redis = new Redis(url, { maxRetriesPerRequest: 1 });
    redis.on('error', (error) => this.logger.warn(`Redis: ${error.message}`));
    return redis;
  }

  private deliver(topic: string, message: BusMessage) {
    for (const listener of [...(this.listeners.get(topic) ?? [])]) {
      listener(message);
    }
  }

  private announceGap() {
    for (const topic of this.listeners.keys()) {
      this.deliver(topic, { type: 'resync' });
    }
  }
}
