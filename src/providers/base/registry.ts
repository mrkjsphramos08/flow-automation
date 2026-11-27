import type { ProviderId } from '../../types/domain';
import type { GenerationProviderAdapter } from './types';

export class ProviderRegistry {
  private readonly adapters = new Map<ProviderId, GenerationProviderAdapter>();

  register(adapter: GenerationProviderAdapter): void {
    this.adapters.set(adapter.id, adapter);
  }

  get(id: ProviderId): GenerationProviderAdapter {
    const found = this.adapters.get(id);
    if (!found) {
      throw new Error(`Provider adapter "${id}" is not registered.`);
    }
    return found;
  }

  list(): GenerationProviderAdapter[] {
    return Array.from(this.adapters.values());
  }
}
