import * as vscode from "vscode";
import * as fs from "fs";
import * as path from "path";

type MenuItem = {
	title: string;
	miniLabel?: string;
	code?: string;
	path?: string;
	enabled?: boolean;
	hideInNav?: boolean;
	children?: MenuItem[];
};

class MenuNode extends vscode.TreeItem {
	constructor(
		public readonly item: MenuItem,
		public readonly workspaceRoot: string,
		public readonly level: number,
		public readonly activePath?: string
	) {
		super(
			item.title,
			item.children?.length
				? vscode.TreeItemCollapsibleState.Collapsed
				: vscode.TreeItemCollapsibleState.None
		);

		this.description = item.code || item.miniLabel || "";

		const exists = item.path
			? fs.existsSync(path.join(workspaceRoot, item.path))
			: true;

		const isActive = item.path === activePath;

		if (item.path) {
			this.command = {
				command: "jjstarMenu.openPage",
				title: "Open Page",
				arguments: [item.path],
			};
		}

		if (isActive) {
			this.iconPath = new vscode.ThemeIcon(
				"arrow-right",
				new vscode.ThemeColor("charts.green")
			);
			this.label = `현재: ${item.title}`;
		} else if (!exists) {
			this.iconPath = new vscode.ThemeIcon(
				"error",
				new vscode.ThemeColor("errorForeground")
			);
		} else if (level === 0) {
			this.iconPath = new vscode.ThemeIcon(
				"folder",
				new vscode.ThemeColor("charts.blue")
			);
		} else if (level === 1) {
			this.iconPath = new vscode.ThemeIcon(
				"folder-opened",
				new vscode.ThemeColor("charts.purple")
			);
		} else {
			this.iconPath = new vscode.ThemeIcon(
				"file-code",
				new vscode.ThemeColor("charts.orange")
			);
		}

		if (item.path && !exists) {
			this.contextValue = "missingPage";
			this.tooltip = `파일 없음: ${item.path}`;
		} else if (item.path) {
			this.contextValue = "page";
			this.tooltip = item.path;
		} else {
			this.contextValue = "category";
		}
	}
}

class MenuProvider implements vscode.TreeDataProvider<MenuNode> {
	private menuData: MenuItem[] = [];
	private searchText = "";
	private activePath = "";

	private _onDidChangeTreeData =
		new vscode.EventEmitter<MenuNode | undefined | null | void>();

	readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

	constructor(private workspaceRoot: string) {
		this.loadMenu();
	}

	loadMenu(): void {
		try {
			const menuPath = path.join(this.workspaceRoot, "data", "menu.js");
			const raw = fs.readFileSync(menuPath, "utf8");

			const matched = raw.match(/\[[\s\S]*\]/);

			if (!matched) {
				vscode.window.showErrorMessage("menu.js 배열을 찾지 못했습니다.");
				this.menuData = [];
				return;
			}

			this.menuData = new Function(`return ${matched[0]}`)();
		} catch (err) {
			vscode.window.showErrorMessage(`menu.js 로드 실패: ${String(err)}`);
			this.menuData = [];
		}
	}

	refresh(): void {
		this.loadMenu();
		this._onDidChangeTreeData.fire();
	}

	setSearchText(text: string): void {
		this.searchText = text.trim().toLowerCase();
		this._onDidChangeTreeData.fire();
	}

	setActiveFile(filePath: string): void {
		this.activePath = filePath.replaceAll("\\", "/");
		this._onDidChangeTreeData.fire();
	}

	getTreeItem(element: MenuNode): vscode.TreeItem {
		return element;
	}

	getChildren(element?: MenuNode): Thenable<MenuNode[]> {
		const items = element ? element.item.children || [] : this.menuData;
		const level = element ? element.level + 1 : 0;

		const visibleItems = this.filterVisibleItems(items);

		return Promise.resolve(
			visibleItems.map(
				(item) =>
					new MenuNode(
						item,
						this.workspaceRoot,
						level,
						this.activePath
					)
			)
		);
	}

	private filterVisibleItems(items: MenuItem[]): MenuItem[] {
		return items
			.filter((item) => item.enabled === true && item.hideInNav !== true)
			.map((item) => {
				const children = item.children
					? this.filterVisibleItems(item.children)
					: [];

				return {
					...item,
					children,
				};
			})
			.filter((item) => {
				if (!this.searchText) {
					return true;
				}

				const target = [
					item.title,
					item.miniLabel,
					item.code,
					item.path,
				]
					.filter(Boolean)
					.join(" ")
					.toLowerCase();

				return target.includes(this.searchText) || !!item.children?.length;
			});
	}
}

export function activate(context: vscode.ExtensionContext) {
	const workspaceRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;

	if (!workspaceRoot) {
		vscode.window.showErrorMessage("워크스페이스를 열어주세요.");
		return;
	}

	const provider = new MenuProvider(workspaceRoot);

	context.subscriptions.push(
		vscode.window.registerTreeDataProvider("jjstarMenuView", provider)
	);

	context.subscriptions.push(
		vscode.commands.registerCommand("jjstarMenu.refresh", () => {
			provider.refresh();
			vscode.window.showInformationMessage("JJSTAR Menu 새로고침 완료");
		})
	);

	context.subscriptions.push(
		vscode.commands.registerCommand("jjstarMenu.search", async () => {
			const keyword = await vscode.window.showInputBox({
				prompt: "메뉴명, 코드, 파일명으로 검색",
				placeHolder: "예: 버스, L04BUSA, 통학",
			});

			provider.setSearchText(keyword || "");
		})
	);

	context.subscriptions.push(
		vscode.commands.registerCommand(
			"jjstarMenu.openPage",
			async (pagePath: string) => {
				const fullPath = path.join(workspaceRoot, pagePath);

				if (!fs.existsSync(fullPath)) {
					vscode.window.showWarningMessage(`파일 없음: ${pagePath}`);
					return;
				}

				const doc = await vscode.workspace.openTextDocument(fullPath);
				await vscode.window.showTextDocument(doc);
			}
		)
	);

	context.subscriptions.push(
		vscode.commands.registerCommand(
			"jjstarMenu.createPage",
			async (node: MenuNode) => {
				if (!node?.item?.path) {
					return;
				}

				const fullPath = path.join(workspaceRoot, node.item.path);

				if (fs.existsSync(fullPath)) {
					vscode.window.showInformationMessage("이미 파일이 있습니다.");
					return;
				}

				fs.mkdirSync(path.dirname(fullPath), { recursive: true });

				const html = `<!DOCTYPE html>
<html lang="ko">
<head>
	<meta charset="UTF-8" />
	<meta name="viewport" content="width=device-width, initial-scale=1.0" />
	<title>${node.item.title}</title>
</head>
<body>
	<div class="guide-l3-content">
		<h1>${node.item.title}</h1>
	</div>
</body>
</html>
`;

				fs.writeFileSync(fullPath, html, "utf8");

				provider.refresh();

				const doc = await vscode.workspace.openTextDocument(fullPath);
				await vscode.window.showTextDocument(doc);
			}
		)
	);

	context.subscriptions.push(
		vscode.workspace.onDidSaveTextDocument((doc) => {
			const savedPath = doc.uri.fsPath.replaceAll("\\", "/");

			if (savedPath.endsWith("/data/menu.js")) {
				provider.refresh();
			}
		})
	);

	context.subscriptions.push(
		vscode.window.onDidChangeActiveTextEditor((editor) => {
			if (!editor) {
				return;
			}

			const filePath = editor.document.uri.fsPath;

			if (!filePath.endsWith(".html")) {
				return;
			}

			const relativePath = path
				.relative(workspaceRoot, filePath)
				.replaceAll("\\", "/");

			provider.setActiveFile(relativePath);
		})
	);
}

export function deactivate() {}