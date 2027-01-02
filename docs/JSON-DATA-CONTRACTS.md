# BalaBase JSON Data Contracts

BalaBase includes a dependency-free JSON contract validator for applications that need
consistent payload validation before data is accepted or exchanged.

## Supported contract keywords

The initial bounded contract profile supports:

- Types: object, array, string, number, integer, boolean and null
- Object properties, required fields and additional-property policies
- Array item schemas, minimum/maximum item counts and structural uniqueness
- String minimum/maximum lengths
- Numeric minimum/maximum values
- Enum and constant values

Unsupported keywords and malformed schemas fail closed with a `TypeError`. The validator
does not silently ignore unknown schema behavior.

## Usage

```js
import { validateJsonDataContract } from "./src/contracts/json-data-contract.js";

const contract = {
  type: "object",
  required: ["email"],
  additionalProperties: false,
  properties: {
    email: { type: "string", minLength: 3, maxLength: 254 },
    age: { type: "integer", minimum: 0 }
  }
};

const result = validateJsonDataContract(
  { email: "developer@example.test", age: 18 },
  contract
);

if (!result.valid) {
  // Return structured validation errors to the caller.
}
```

Each issue contains a JSON Pointer path, the failed keyword and a bounded message.
Validation has configurable maximum depth and issue count to constrain resource use.
The validator is a reusable foundation; it does not yet automatically enforce contracts
on database writes or API routes.
