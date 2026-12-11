/**
 * Pure-Python wheels that Pyodide's lock file does not list. They are fetched
 * once with the runtime, cached under the same key and installed with
 * micropip from local files, so Black never needs the network after setup.
 *
 * Order matters: dependencies come before Black.
 */
export interface OfflineWheel {
	name: string;
	fileName: string;
	url: string;
	sha256: string;
	bytes: number;
}

export const OFFLINE_WHEELS: readonly OfflineWheel[] = [
	{
		name: "typing_extensions",
		fileName: "typing_extensions-4.12.2-py3-none-any.whl",
		url: "https://files.pythonhosted.org/packages/26/9f/ad63fc0248c5379346306f8668cda6e2e2e9c95e01216d2b8ffd9ff037d0/typing_extensions-4.12.2-py3-none-any.whl",
		sha256: "04e5ca0351e0f3f85c6853954072df659d0d13fac324d0072316b67d7794700d",
		bytes: 37438,
	},
	{
		name: "mypy_extensions",
		fileName: "mypy_extensions-1.0.0-py3-none-any.whl",
		url: "https://files.pythonhosted.org/packages/2a/e2/5d3f6ada4297caebe1a2add3b126fe800c96f56dbe5d1988a2cbe0b267aa/mypy_extensions-1.0.0-py3-none-any.whl",
		sha256: "4392f6c0eb8a5668a69e23d168ffa70f0be9ccfd32b5cc2d26a34ae5b844552d",
		bytes: 4695,
	},
	{
		name: "pathspec",
		fileName: "pathspec-0.12.1-py3-none-any.whl",
		url: "https://files.pythonhosted.org/packages/cc/20/ff623b09d963f88bfde16306a54e12ee5ea43e9b597108672ff3a408aad6/pathspec-0.12.1-py3-none-any.whl",
		sha256: "a0d503e138a4c123b27490a4f7beda6a01c6f288df0e4a8b79c7eb0dc7b4cc08",
		bytes: 31191,
	},
	{
		name: "platformdirs",
		fileName: "platformdirs-4.2.2-py3-none-any.whl",
		url: "https://files.pythonhosted.org/packages/68/13/2aa1f0e1364feb2c9ef45302f387ac0bd81484e9c9a4c5688a322fbdfd08/platformdirs-4.2.2-py3-none-any.whl",
		sha256: "2d7a1657e36a80ea911db832a8a6ece5ee53d8de21edd5cc5879af6530b1bfee",
		bytes: 18146,
	},
	{
		name: "black",
		fileName: "black-24.4.2-py3-none-any.whl",
		url: "https://files.pythonhosted.org/packages/0f/89/294c9a6b6c75a08da55e9d05321d0707e9418735e3062b12ef0f54c33474/black-24.4.2-py3-none-any.whl",
		sha256: "d36ed1124bb81b32f8614555b34cc4259c3fbc7eec17870e8ff8ded335b58d8c",
		bytes: 205925,
	},
	{
		name: "seaborn",
		fileName: "seaborn-0.13.2-py3-none-any.whl",
		url: "https://files.pythonhosted.org/packages/83/11/00d3c3dfc25ad54e731d91449895a79e4bf2384dc3ac01809010ba88f6d5/seaborn-0.13.2-py3-none-any.whl",
		sha256: "636f8336facf092165e27924f223d3c62ca560b1f2bb5dff7ab7fad265361987",
		bytes: 294914,
	},
	{
		name: "openpyxl",
		fileName: "openpyxl-3.1.5-py2.py3-none-any.whl",
		url: "https://files.pythonhosted.org/packages/c0/da/977ded879c29cbd04de313843e76868e6e13408a94ed6b987245dc7c8506/openpyxl-3.1.5-py2.py3-none-any.whl",
		sha256: "5282c12b107bffeef825f4617dc029afaf41d0ea60823bbb665ef3079dc79de2",
		bytes: 250910,
	},
	{
		name: "et_xmlfile",
		fileName: "et_xmlfile-2.0.0-py3-none-any.whl",
		url: "https://files.pythonhosted.org/packages/c1/8b/5fe2cc11fee489817272089c4203e679c63b570a5aaeb18d852ae3cbba6a/et_xmlfile-2.0.0-py3-none-any.whl",
		sha256: "7a91720bc756843502c3b7504c77b8fe44217c85c537d85037f0f536151b2caa",
		bytes: 18059,
	},
];

/** Black's wheels plus its pure-Python dependencies. */
export const BLACK_WHEELS = OFFLINE_WHEELS.filter((wheel) =>
	["typing_extensions", "mypy_extensions", "pathspec", "platformdirs", "black"].includes(
		wheel.name,
	),
);

/** The optional data and plotting wheels. */
export const EXTRA_WHEELS = OFFLINE_WHEELS.filter((wheel) =>
	["seaborn", "openpyxl", "et_xmlfile"].includes(wheel.name),
);

export const OFFLINE_WHEEL_NAMES: readonly string[] = OFFLINE_WHEELS.map(
	(wheel) => wheel.fileName,
);

export const OFFLINE_WHEEL_BYTES = OFFLINE_WHEELS.reduce(
	(sum, wheel) => sum + wheel.bytes,
	0,
);

export function wheelFor(fileName: string): OfflineWheel | null {
	return OFFLINE_WHEELS.find((wheel) => wheel.fileName === fileName) ?? null;
}
