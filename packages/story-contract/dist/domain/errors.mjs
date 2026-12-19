export class StoryContractError extends Error {
    code;
    constructor(code, message) {
        super(message);
        this.name = 'StoryContractError';
        this.code = code;
    }
}
export function fail(code, message) {
    throw new StoryContractError(code, message);
}
