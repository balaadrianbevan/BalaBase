/*
 * BALABASE AUTHORIZATION COMPONENT REGISTRY
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

export class Stage17AuthorizationComponentRegistry {
  constructor() {
    this.components = new Map();
    this.sealed = false;
  }

  register(name, component) {
    if (this.sealed) {
      throw new Error("Registry is sealed");
    }

    if (
      typeof name !== "string" ||
      !name.trim()
    ) {
      throw new TypeError("Component name is required");
    }

    if (!component || typeof component !== "object") {
      throw new TypeError("Component is required");
    }

    if (this.components.has(name)) {
      throw new Error(`Duplicate component: ${name}`);
    }

    this.components.set(name, component);
    return component;
  }

  require(name, methods = []) {
    const component = this.components.get(name);

    if (!component) {
      throw new Error(`Missing component: ${name}`);
    }

    for (const method of methods) {
      if (typeof component[method] !== "function") {
        throw new Error(
          `${name}.${method} is unavailable`
        );
      }
    }

    return component;
  }

  seal() {
    this.sealed = true;
    return this;
  }

  get(name) {
    return this.components.get(name) ?? null;
  }

  list() {
    return Object.freeze([...this.components.keys()]);
  }
}
