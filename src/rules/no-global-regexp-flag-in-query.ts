import { ASTUtils } from '@typescript-eslint/utils';

import { createTestingLibraryRule } from '../create-testing-library-rule';
import {
	isMemberExpression,
	isCallExpression,
	isProperty,
	isObjectExpression,
	getDeepestIdentifierNode,
	isLiteral,
	isNewExpression,
} from '../node-utils';

import type { TSESTree } from '@typescript-eslint/utils';

const RULE_NAME = 'no-global-regexp-flag-in-query';
export type MessageIds = 'noGlobalRegExpFlagInQuery';
type Options = [];

export default createTestingLibraryRule<Options, MessageIds>({
	name: RULE_NAME,
	meta: {
		type: 'suggestion',
		docs: {
			description: 'Disallow the use of the global RegExp flag (/g) in queries',
			recommendedConfig: {
				dom: 'error',
				angular: 'error',
				react: 'error',
				vue: 'error',
				svelte: 'error',
				marko: 'error',
			},
		},
		messages: {
			noGlobalRegExpFlagInQuery:
				'Avoid using the global RegExp flag (/g) in queries',
		},
		fixable: 'code',
		schema: [],
	},
	defaultOptions: [],
	create(context, _, helpers) {
		/**
		 * Gets the node containing the global flag of a RegExp, and the text to replace
		 * it with to remove the flag. It supports both `/foo/g` and `new RegExp('foo', 'g')`.
		 */
		function getGlobalFlagReplacement(
			node: TSESTree.Node | null | undefined
		): { node: TSESTree.Node; text: string } | null {
			if (
				isLiteral(node) &&
				'regex' in node &&
				node.regex.flags.includes('g')
			) {
				const splitter = node.raw.lastIndexOf('/');
				const raw = node.raw.substring(0, splitter);
				const flags = node.raw.substring(splitter + 1);

				return { node, text: `${raw}/${flags.replace('g', '')}` };
			}

			if (
				isNewExpression(node) &&
				ASTUtils.isIdentifier(node.callee) &&
				node.callee.name === 'RegExp'
			) {
				const flagsNode = node.arguments[1];

				if (
					isLiteral(flagsNode) &&
					typeof flagsNode.value === 'string' &&
					flagsNode.value.includes('g')
				) {
					return { node: flagsNode, text: flagsNode.raw.replace('g', '') };
				}
			}

			return null;
		}

		/**
		 * Checks if node is reportable (has a regex that contains 'g') and if it is, reports it with `context.report()`.
		 *
		 * @param node Node to be checked
		 * @returns {Boolean} indicating if the node was reported
		 */
		function reportGlobalRegex(node: TSESTree.Node) {
			const replacement = getGlobalFlagReplacement(node);

			if (!replacement) {
				return false;
			}

			context.report({
				node,
				messageId: 'noGlobalRegExpFlagInQuery',
				fix: (fixer) => fixer.replaceText(replacement.node, replacement.text),
			});
			return true;
		}

		function getArguments(identifierNode: TSESTree.Identifier) {
			if (isCallExpression(identifierNode.parent)) {
				return identifierNode.parent.arguments;
			} else if (
				isMemberExpression(identifierNode.parent) &&
				isCallExpression(identifierNode.parent.parent)
			) {
				return identifierNode.parent.parent.arguments;
			}

			return [];
		}

		// Helper array to store variable nodes that have a regex
		// e.g. `const countRegExp = /count/gi` will be store here
		const variableNodesWithRegexs: TSESTree.VariableDeclarator[] = [];

		function hasRegexInVariable(
			identifier: TSESTree.Identifier
		): TSESTree.VariableDeclarator | undefined {
			return variableNodesWithRegexs.find((varNode) => {
				if (
					ASTUtils.isVariableDeclarator(varNode) &&
					ASTUtils.isIdentifier(varNode.id)
				) {
					return varNode.id.name === identifier.name;
				}
				return undefined;
			});
		}

		return {
			// internal helper function, helps store all variables with regex to `variableNodesWithRegexs`
			// could potentially be refactored to using context.getDeclaredVariables()
			VariableDeclarator(node: TSESTree.Node) {
				if (
					ASTUtils.isVariableDeclarator(node) &&
					getGlobalFlagReplacement(node.init)
				) {
					variableNodesWithRegexs.push(node);
				}
			},
			CallExpression(node) {
				const identifierNode = getDeepestIdentifierNode(node);
				if (!identifierNode || !helpers.isQuery(identifierNode)) {
					return;
				}

				const [firstArg, secondArg] = getArguments(identifierNode);

				const firstArgumentHasError = firstArg
					? reportGlobalRegex(firstArg)
					: false;
				if (firstArgumentHasError) {
					return;
				}

				// Case issue #592: a variable that has a regex is passed to testing library query

				if (ASTUtils.isIdentifier(firstArg)) {
					const regexVariableNode = hasRegexInVariable(firstArg);
					if (regexVariableNode !== undefined) {
						context.report({
							node: firstArg,
							messageId: 'noGlobalRegExpFlagInQuery',
							fix(fixer) {
								const replacement = getGlobalFlagReplacement(
									regexVariableNode.init
								);

								return replacement
									? fixer.replaceText(replacement.node, replacement.text)
									: null;
							},
						});
					}
				}

				if (isObjectExpression(secondArg)) {
					const namePropertyNode = secondArg.properties.find(
						(p) =>
							isProperty(p) &&
							ASTUtils.isIdentifier(p.key) &&
							p.key.name === 'name'
					) as TSESTree.Property | undefined;

					if (namePropertyNode) {
						reportGlobalRegex(namePropertyNode.value);
					}
				}
			},
		};
	},
});
