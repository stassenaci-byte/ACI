export class ProviderError extends Error {
    httpStatus;
    code;
    options;
    constructor(httpStatus, code, message, options) {
        super(message);
        this.httpStatus = httpStatus;
        this.code = code;
        this.options = options;
        this.name = "ProviderError";
    }
}
//# sourceMappingURL=provider.js.map