const NOTHING = { kind: 'pending', steps: [] };
const firstPlan = async (order, input) => {
    const answers = [];
    for (const resolver of order) {
        const resolution = await resolver.resolve(input);
        if (resolution.kind === 'resolved' || resolution.kind === 'stale')
            return resolution;
        answers.push(resolution);
    }
    return answers.find((answer) => answer.kind === 'pending') ?? NOTHING;
};
export const chainResolver = ({ override, library, llm }) => {
    const order = llm === undefined ? [override, library] : [override, library, llm];
    return { resolve: (input) => firstPlan(order, input) };
};
