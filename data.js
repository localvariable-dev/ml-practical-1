/* Verified passenger records taken verbatim from the attached Titanic CSV dataset.
   Includes rows 1..28 plus rows 62 and 830 (which demonstrate missing embarked values). */
window.TITANIC_RECORDS = [
  { passengerId: 1, survived: 0, pclass: 3, name: "Braund, Mr. Owen Harris", sex: "male", age: 22, sibSp: 1, parch: 0, ticket: "A/5 21171", fare: 7.25, cabin: null, embarked: "S" },
  { passengerId: 2, survived: 1, pclass: 1, name: "Cumings, Mrs. John Bradley (Florence Briggs Thayer)", sex: "female", age: 38, sibSp: 1, parch: 0, ticket: "PC 17599", fare: 71.2833, cabin: "C85", embarked: "C" },
  { passengerId: 3, survived: 1, pclass: 3, name: "Heikkinen, Miss. Laina", sex: "female", age: 26, sibSp: 0, parch: 0, ticket: "STON/O2. 3101282", fare: 7.925, cabin: null, embarked: "S" },
  { passengerId: 4, survived: 1, pclass: 1, name: "Futrelle, Mrs. Jacques Heath (Lily May Peel)", sex: "female", age: 35, sibSp: 1, parch: 0, ticket: "113803", fare: 53.1, cabin: "C123", embarked: "S" },
  { passengerId: 5, survived: 0, pclass: 3, name: "Allen, Mr. William Henry", sex: "male", age: 35, sibSp: 0, parch: 0, ticket: "373450", fare: 8.05, cabin: null, embarked: "S" },
  { passengerId: 6, survived: 0, pclass: 3, name: "Moran, Mr. James", sex: "male", age: null, sibSp: 0, parch: 0, ticket: "330877", fare: 8.4583, cabin: null, embarked: "Q" },
  { passengerId: 7, survived: 0, pclass: 1, name: "McCarthy, Mr. Timothy J", sex: "male", age: 54, sibSp: 0, parch: 0, ticket: "17463", fare: 51.8625, cabin: "E46", embarked: "S" },
  { passengerId: 8, survived: 0, pclass: 3, name: "Palsson, Master. Gosta Leonard", sex: "male", age: 2, sibSp: 3, parch: 1, ticket: "349909", fare: 21.075, cabin: null, embarked: "S" },
  { passengerId: 9, survived: 1, pclass: 3, name: "Johnson, Mrs. Oscar W (Elisabeth Vilhelmina Berg)", sex: "female", age: 27, sibSp: 0, parch: 2, ticket: "347742", fare: 11.1333, cabin: null, embarked: "S" },
  { passengerId: 10, survived: 1, pclass: 2, name: "Nasser, Mrs. Nicholas (Adele Achem)", sex: "female", age: 14, sibSp: 1, parch: 0, ticket: "237736", fare: 30.0708, cabin: null, embarked: "C" },
  { passengerId: 11, survived: 1, pclass: 3, name: "Sandstrom, Miss. Marguerite Rut", sex: "female", age: 4, sibSp: 1, parch: 1, ticket: "PP 9549", fare: 16.7, cabin: "G6", embarked: "S" },
  { passengerId: 12, survived: 1, pclass: 1, name: "Bonnell, Miss. Elizabeth", sex: "female", age: 58, sibSp: 0, parch: 0, ticket: "113783", fare: 26.55, cabin: "C103", embarked: "S" },
  { passengerId: 13, survived: 0, pclass: 3, name: "Saundercock, Mr. William Henry", sex: "male", age: 20, sibSp: 0, parch: 0, ticket: "A/5. 2151", fare: 8.05, cabin: null, embarked: "S" },
  { passengerId: 14, survived: 0, pclass: 3, name: "Andersson, Mr. Anders Johan", sex: "male", age: 39, sibSp: 1, parch: 5, ticket: "347082", fare: 31.275, cabin: null, embarked: "S" },
  { passengerId: 15, survived: 0, pclass: 3, name: "Vestrom, Miss. Hulda Amanda Adolfina", sex: "female", age: 14, sibSp: 0, parch: 0, ticket: "350406", fare: 7.8542, cabin: null, embarked: "S" },
  { passengerId: 16, survived: 1, pclass: 2, name: "Hewlett, Mrs. (Mary D Kingcome)", sex: "female", age: 55, sibSp: 0, parch: 0, ticket: "248706", fare: 16, cabin: null, embarked: "S" },
  { passengerId: 17, survived: 0, pclass: 3, name: "Rice, Master. Eugene", sex: "male", age: 2, sibSp: 4, parch: 1, ticket: "382652", fare: 29.125, cabin: null, embarked: "Q" },
  { passengerId: 18, survived: 1, pclass: 2, name: "Williams, Mr. Charles Eugene", sex: "male", age: null, sibSp: 0, parch: 0, ticket: "244373", fare: 13, cabin: null, embarked: "S" },
  { passengerId: 19, survived: 0, pclass: 3, name: "Vander Planke, Mrs. Julius (Emelia Maria Vandemoortele)", sex: "female", age: 31, sibSp: 1, parch: 0, ticket: "345763", fare: 18, cabin: null, embarked: "S" },
  { passengerId: 20, survived: 1, pclass: 3, name: "Masselmani, Mrs. Fatima", sex: "female", age: null, sibSp: 0, parch: 0, ticket: "2649", fare: 7.225, cabin: null, embarked: "C" },
  { passengerId: 21, survived: 0, pclass: 2, name: "Fynney, Mr. Joseph J", sex: "male", age: 35, sibSp: 0, parch: 0, ticket: "239865", fare: 26, cabin: null, embarked: "S" },
  { passengerId: 22, survived: 1, pclass: 2, name: "Beesley, Mr. Lawrence", sex: "male", age: 34, sibSp: 0, parch: 0, ticket: "248698", fare: 13, cabin: "D56", embarked: "S" },
  { passengerId: 23, survived: 1, pclass: 3, name: 'McGowan, Miss. Anna "Annie"', sex: "female", age: 15, sibSp: 0, parch: 0, ticket: "330923", fare: 8.0292, cabin: null, embarked: "Q" },
  { passengerId: 24, survived: 1, pclass: 1, name: "Sloper, Mr. William Thompson", sex: "male", age: 28, sibSp: 0, parch: 0, ticket: "113788", fare: 35.5, cabin: "A6", embarked: "S" },
  { passengerId: 25, survived: 0, pclass: 3, name: "Palsson, Miss. Torborg Danira", sex: "female", age: 8, sibSp: 3, parch: 1, ticket: "349909", fare: 21.075, cabin: null, embarked: "S" },
  { passengerId: 26, survived: 1, pclass: 3, name: "Asplund, Mrs. Carl Oscar (Selma Augusta Emilia Johansson)", sex: "female", age: 38, sibSp: 1, parch: 5, ticket: "347077", fare: 31.3875, cabin: null, embarked: "S" },
  { passengerId: 27, survived: 0, pclass: 3, name: "Emir, Mr. Farred Chehab", sex: "male", age: null, sibSp: 0, parch: 0, ticket: "2631", fare: 7.225, cabin: null, embarked: "C" },
  { passengerId: 28, survived: 0, pclass: 1, name: "Fortune, Mr. Charles Alexander", sex: "male", age: 19, sibSp: 3, parch: 2, ticket: "19950", fare: 263, cabin: "C23 C25 C27", embarked: "S" },
  { passengerId: 62, survived: 1, pclass: 1, name: "Icard, Miss. Amelie", sex: "female", age: 38, sibSp: 0, parch: 0, ticket: "113572", fare: 80, cabin: "B28", embarked: null },
  { passengerId: 830, survived: 1, pclass: 1, name: "Stone, Mrs. George Nelson (Martha Evelyn)", sex: "female", age: 62, sibSp: 0, parch: 0, ticket: "113572", fare: 80, cabin: "B28", embarked: null }
];

window.SUBSET_PRESETS = {
  curated15: {
    id: "curated15",
    label: "Curated 15-Passenger Teaching Subset",
    description: "15 passengers selected from the attached CSV to include missing age (4 rows), missing embarked (2 rows), all 3 classes, and wide fare spread (7.23 to 263.00).",
    ids: [1, 2, 6, 7, 8, 10, 11, 17, 18, 20, 21, 27, 28, 62, 830]
  },
  colab30: {
    id: "colab30",
    label: "30-Passenger Subset (24 Train / 6 Test)",
    description: "30 real records matching the PDF's 80/20 split example (24 training records, 6 testing records), including missing age and embarked values.",
    ids: [1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,62,830]
  },
  first15: {
    id: "first15",
    label: "First 15 Passengers (IDs 1 to 15)",
    description: "Sequential slice from the top of the attached CSV (Passenger IDs 1 through 15).",
    ids: [1,2,3,4,5,6,7,8,9,10,11,12,13,14,15]
  }
};

window.PIPELINE_STAGES = [
  {
    id: "raw",
    index: 0,
    shortLabel: "0. Raw CSV",
    title: "Raw CSV Dataset (df)",
    stepsRef: "Steps 5 to 9",
    summary: "All 12 columns as read by pd.read_csv(). Missing values appear as empty cells (NaN), and columns like name, ticket, and cabin are still present."
  },
  {
    id: "select",
    index: 1,
    shortLabel: "1. Features & Target",
    title: "Separate X (Features) and y (Target)",
    stepsRef: "Steps 10 to 11",
    summary: "Drop non-feature identifiers and separate survived into y. Input features split into numeric_features (age, sibSp, parch, fare) and categorical_features (pclass, sex, embarked)."
  },
  {
    id: "split",
    index: 2,
    shortLabel: "2. Train / Test Split",
    title: "Stratified 80/20 Train/Test Split",
    stepsRef: "Step 12",
    summary: "Partition rows into 80% training and 20% testing using stratify=y before calculating any medians, modes, or scaling statistics to prevent data leakage."
  },
  {
    id: "impute",
    index: 3,
    shortLabel: "3. Imputation",
    title: "Median & Most-Frequent Imputation",
    stepsRef: "Steps 13 to 14",
    summary: "SimpleImputer(strategy='median') fills missing numeric values using the training median. SimpleImputer(strategy='most_frequent') fills missing categorical values using the training mode."
  },
  {
    id: "encode",
    index: 4,
    shortLabel: "4. One-Hot Encoding",
    title: "Categorical One-Hot Encoding",
    stepsRef: "Step 15",
    summary: "OneHotEncoder(handle_unknown='ignore') converts categorical columns (pclass, sex, embarked) into binary 0/1 indicator columns learned from X_train."
  },
  {
    id: "scale",
    index: 5,
    shortLabel: "5. Standard Scaling",
    title: "StandardScaler Z-Score Normalization",
    stepsRef: "Step 16",
    summary: "StandardScaler transforms numeric columns via Z = (X - mu) / sigma, where mu and sigma are learned strictly from X_train so age and fare share a comparable scale."
  },
  {
    id: "final",
    index: 6,
    shortLabel: "6. ColumnTransformer",
    title: "Final Model-Ready DataFrame",
    stepsRef: "Steps 17 to 26",
    summary: "ColumnTransformer combines numeric_transformer and categorical_transformer into X_train_ready and X_test_ready with 0 missing values and numeric-only columns."
  }
];

window.LIBRARIES_TABLE = [
  { name: "Pandas", importCode: "import pandas as pd", purpose: "Reading and manipulating tabular datasets (DataFrames)" },
  { name: "NumPy", importCode: "import numpy as np", purpose: "Numerical array operations and math support" },
  { name: "train_test_split", importCode: "from sklearn.model_selection import train_test_split", purpose: "Dividing data into training and testing sets" },
  { name: "SimpleImputer", importCode: "from sklearn.impute import SimpleImputer", purpose: "Handling missing (NaN) values via median or mode" },
  { name: "OneHotEncoder", importCode: "from sklearn.preprocessing import OneHotEncoder", purpose: "Encoding categorical text/class values into binary columns" },
  { name: "StandardScaler", importCode: "from sklearn.preprocessing import StandardScaler", purpose: "Standardizing numerical features to mean 0 and unit variance" },
  { name: "ColumnTransformer", importCode: "from sklearn.compose import ColumnTransformer", purpose: "Applying different preprocessing pipelines to different columns" },
  { name: "Pipeline", importCode: "from sklearn.pipeline import Pipeline", purpose: "Chaining sequential preprocessing steps cleanly" }
];

window.PRACTICAL_PARTS = [
  {
    id: "part-a",
    code: "Part A",
    phase: "Phase 1",
    title: "Open Google Colab and upload the dataset",
    description: "Set up your cloud notebook environment and load the CSV file into Colab's /content/ directory.",
    steps: [
      {
        num: 1,
        title: "Open Google Colab",
        body: "Go to Google Colab (colab.research.google.com), sign in with your Google account if prompted, and click New Notebook to open a blank notebook.",
        code: null,
        notes: ["Keep the notebook tab open alongside this guide while executing each cell in order."]
      },
      {
        num: 2,
        title: "Rename the notebook",
        body: "Click the notebook name in the top-left corner (usually Untitled.ipynb) and rename it to match the practical specification.",
        code: "ML_Practical_1_Feature_Engineering.ipynb",
        codeLang: "text",
        notes: ["Using a descriptive filename keeps your academic practical submissions organized in Google Drive."]
      },
      {
        num: 3,
        title: "Upload the Titanic CSV dataset",
        body: "In Google Colab's left sidebar, click the Folder icon, click the Upload icon, select your downloaded Titanic CSV file, and wait until it appears under /content/.",
        code: null,
        notes: [
          "Uploaded files in Colab live in /content/ during your active runtime session.",
          "Check the exact filename in the file list (for example Titanic_Dataset.csv or Titanic_Practical1_Teaching_Dataset.csv) before running Step 5."
        ]
      }
    ]
  },
  {
    id: "part-b",
    code: "Part B",
    phase: "Phase 1",
    title: "Import libraries and explore the dataset",
    description: "Execute each Python code cell separately using Shift + Enter or the play button on the left of the cell.",
    steps: [
      {
        num: 4,
        title: "Import required Python libraries",
        body: "Create your first code cell and import Pandas, NumPy, and the Scikit-learn preprocessing utilities.",
        code: `import pandas as pd
import numpy as np

from sklearn.model_selection import train_test_split
from sklearn.impute import SimpleImputer
from sklearn.preprocessing import OneHotEncoder, StandardScaler
from sklearn.compose import ColumnTransformer
from sklearn.pipeline import Pipeline`,
        codeLang: "python",
        notes: ["Instead of coding imputation, encoding, and scaling math manually, Scikit-learn provides tested, reusable transformers."]
      },
      {
        num: 5,
        title: "Read the CSV dataset",
        body: "Load the uploaded CSV into a Pandas DataFrame named df and display it.",
        code: `# Use the exact filename you uploaded to /content/
df = pd.read_csv('/content/Titanic_Dataset.csv')
df`,
        codeLang: "python",
        stageLink: "raw",
        notes: [
          "Schema check between PDF and attached CSV: the attached CSV uses camelCase headers (passengerId, sibSp) and includes name, ticket, and cabin (12 columns total), while the PDF teaching snippet uses lowercase (passenger_id, sibsp).",
          "Optional tip: run df.columns = df.columns.str.lower() if you want lowercase column names matching the PDF code verbatim."
        ]
      },
      {
        num: 6,
        title: "Display the first five records",
        body: "Inspect the top rows to verify columns, sample values, and missing entries.",
        code: `df.head()

# Optional: view the first ten records
df.head(10)`,
        codeLang: "python",
        stageLink: "raw"
      },
      {
        num: 7,
        title: "Check the dataset dimensions",
        body: "Print the (rows, columns) tuple to confirm how many records and attributes are loaded.",
        code: `df.shape`,
        codeLang: "python",
        stageLink: "raw",
        expectedOutput: "(891, 12) on the full attached CSV  |  (30, 9) in the PDF teaching dataset"
      },
      {
        num: 8,
        title: "Check data types and non-null counts",
        body: "Run df.info() to see column names, non-missing counts, data types (int64, float64, object), and memory usage.",
        code: `df.info()`,
        codeLang: "python",
        stageLink: "raw"
      },
      {
        num: 9,
        title: "Identify missing values",
        body: "Count NaN values in every column. This is the first major diagnostic operation of the practical.",
        code: `df.isnull().sum()`,
        codeLang: "python",
        stageLink: "raw",
        expectedOutput: "Attached full CSV missing counts: age = 177, cabin = 687, embarked = 2 (all other columns = 0).",
        notes: ["Why not immediately drop every row with NaN? Deleting rows discards useful information from other valid columns; imputation preserves those records."]
      }
    ]
  },
  {
    id: "part-c",
    code: "Part C",
    phase: "Phase 2",
    title: "Separate features, target, and split data",
    description: "Group columns by data type, separate X from y, and create a stratified train/test split before fitting any preprocessing.",
    steps: [
      {
        num: 10,
        title: "Separate numerical and categorical columns",
        body: "Define two feature lists because numerical and categorical columns require different preprocessing pipelines.",
        code: `# Note: using 'sibSp' to match the attached CSV header (use 'sibsp' if lowercased)
numeric_features = ['age', 'sibSp', 'parch', 'fare']
categorical_features = ['pclass', 'sex', 'embarked']

print("Numerical features:")
print(numeric_features)

print("\\nCategorical features:")
print(categorical_features)`,
        codeLang: "python",
        stageLink: "select",
        notes: ["Age and Fare are measurable quantities (numerical). Sex, Embarked, and Pclass represent discrete categories."]
      },
      {
        num: 11,
        title: "Separate input features (X) and target variable (y)",
        body: "Keep the feature columns in X and isolate survived as the prediction target y.",
        code: `X = df[numeric_features + categorical_features]
y = df['survived']

print("Input features:")
print(X.head())

print("\\nTarget variable:")
print(y.head())`,
        codeLang: "python",
        stageLink: "select",
        notes: ["If your dataset has only the 9 PDF columns (plus passenger_id), X = df.drop('survived', axis=1) also works cleanly."]
      },
      {
        num: 12,
        title: "Divide the dataset into training (80%) and testing (20%) data",
        body: "Use train_test_split with stratify=y to keep the survival ratio balanced across train and test sets.",
        code: `X_train, X_test, y_train, y_test = train_test_split(
    X,
    y,
    test_size=0.2,
    random_state=42,
    stratify=y
)

print("Training data:", X_train.shape)
print("Testing data:", X_test.shape)`,
        codeLang: "python",
        stageLink: "split",
        notes: ["Important: split BEFORE computing medians, modes, encodings, or scaling parameters. Using test rows during preprocessing causes data leakage."]
      }
    ]
  },
  {
    id: "part-d",
    code: "Part D",
    phase: "Phase 2",
    title: "Handle missing values (Imputation)",
    description: "Replace NaN values without deleting rows by configuring median and mode imputers.",
    steps: [
      {
        num: 13,
        title: "Configure median imputation for numerical features",
        body: "Median imputation replaces missing values in numeric columns (such as age) with the column median, which resists extreme outliers.",
        code: `numeric_imputer = SimpleImputer(strategy='median')`,
        codeLang: "python",
        stageLink: "impute",
        notes: ["For example, in [20, 22, 25, NaN, 30], the sorted known values give median = 23.5 (or 25 in odd lists), filling NaN without skewing from outliers."]
      },
      {
        num: 14,
        title: "Configure most-frequent imputation for categorical features",
        body: "Mode imputation replaces missing categories (such as embarked) with the most common category found in training data.",
        code: `categorical_imputer = SimpleImputer(
    strategy='most_frequent'
)`,
        codeLang: "python",
        stageLink: "impute",
        notes: ["If Embarked in training data is [S, C, S, NaN, S], the mode is 'S', so NaN becomes 'S'."]
      }
    ]
  },
  {
    id: "part-e",
    code: "Part E",
    phase: "Phase 2",
    title: "Categorical encoding (One-Hot Encoding)",
    description: "Convert category labels into numeric binary indicator columns so machine learning models can process them.",
    steps: [
      {
        num: 15,
        title: "Configure OneHotEncoder",
        body: "Create binary 0/1 columns per category and enable handle_unknown='ignore' so unseen categories in test data will not raise errors.",
        code: `encoder = OneHotEncoder(handle_unknown='ignore')`,
        codeLang: "python",
        stageLink: "encode",
        notes: ["Example: Sex (Male/Female) becomes two binary columns Sex_female and Sex_male."]
      }
    ]
  },
  {
    id: "part-f",
    code: "Part F",
    phase: "Phase 2",
    title: "Numerical scaling (StandardScaler)",
    description: "Bring numeric features like Age (0 to 80) and Fare (0 to 512) onto the same standardized Z-score scale.",
    steps: [
      {
        num: 16,
        title: "Configure StandardScaler",
        body: "Standardize numerical features using Z = (X - mu) / sigma, where mean (mu) and standard deviation (sigma) are learned from X_train.",
        code: `scaler = StandardScaler()`,
        codeLang: "python",
        stageLink: "scale",
        notes: ["Without scaling, large-magnitude columns like Fare can dominate distance-based or gradient-based models over smaller-range columns like Age or SibSp."]
      }
    ]
  },
  {
    id: "part-g",
    code: "Part G",
    phase: "Phase 3",
    title: "Combine pipelines and transform datasets",
    description: "Wire imputation, encoding, and scaling into a single ColumnTransformer, then fit on training data and transform both splits.",
    steps: [
      {
        num: 17,
        title: "Create the numerical preprocessing pipeline",
        body: "Chain median imputation followed by standard scaling for all numerical features.",
        code: `numeric_transformer = Pipeline(steps=[
    ('imputer', SimpleImputer(strategy='median')),
    ('scaler', StandardScaler())
])`,
        codeLang: "python",
        stageLink: "scale"
      },
      {
        num: 18,
        title: "Create the categorical preprocessing pipeline",
        body: "Chain most-frequent imputation followed by one-hot encoding for all categorical features.",
        code: `categorical_transformer = Pipeline(steps=[
    ('imputer', SimpleImputer(strategy='most_frequent')),
    ('encoder', OneHotEncoder(handle_unknown='ignore'))
])`,
        codeLang: "python",
        stageLink: "encode"
      },
      {
        num: 19,
        title: "Combine both pipelines using ColumnTransformer",
        body: "Route numeric_features to numeric_transformer and categorical_features to categorical_transformer.",
        code: `preprocessor = ColumnTransformer(
    transformers=[
        ('num', numeric_transformer, numeric_features),
        ('cat', categorical_transformer, categorical_features)
    ]
)`,
        codeLang: "python",
        stageLink: "final"
      },
      {
        num: 20,
        title: "Fit and transform the training data",
        body: "Call fit_transform(X_train) so the preprocessor learns medians, modes, categories, means, and stds from training data and transforms it.",
        code: `X_train_processed = preprocessor.fit_transform(X_train)

print("Processed training data:")
print(X_train_processed)`,
        codeLang: "python",
        stageLink: "final",
        notes: ["fit() learns parameters from X_train; transform() applies them. fit_transform() executes both steps together."]
      },
      {
        num: 21,
        title: "Transform the testing data",
        body: "Call transform(X_test) only (never fit_transform) so test rows are processed using the parameters learned from training data.",
        code: `X_test_processed = preprocessor.transform(X_test)

print("Processed testing data:")
print(X_test_processed)`,
        codeLang: "python",
        stageLink: "final"
      }
    ]
  },
  {
    id: "part-h",
    code: "Part H",
    phase: "Phase 3",
    title: "Verify and export the final dataset",
    description: "Inspect generated column names, wrap the NumPy output in a DataFrame, confirm zero NaNs remain, and export the CSV.",
    steps: [
      {
        num: 22,
        title: "Display the transformed column names",
        body: "Retrieve the full output feature names generated by ColumnTransformer after one-hot encoding.",
        code: `feature_names = preprocessor.get_feature_names_out()
print(feature_names)`,
        codeLang: "python",
        stageLink: "final"
      },
      {
        num: 23,
        title: "Convert the processed array into a DataFrame",
        body: "Reconstruct a readable Pandas DataFrame with feature_names as columns and preserve the original row index.",
        code: `X_train_ready = pd.DataFrame(
    X_train_processed,
    columns=feature_names,
    index=X_train.index
)

X_train_ready.head()`,
        codeLang: "python",
        stageLink: "final"
      },
      {
        num: 24,
        title: "Check whether any missing values remain",
        body: "Confirm across all cells that zero missing values remain in X_train_ready.",
        code: `print("Missing values in processed data:")
print(X_train_ready.isnull().sum().sum())`,
        codeLang: "python",
        stageLink: "final",
        expectedOutput: "0"
      },
      {
        num: 25,
        title: "Compare original and final dataset dimensions",
        body: "Observe how column count increases because categorical columns were expanded into one-hot binary indicators.",
        code: `print("Original dataset shape:", df.shape)
print("Processed training dataset shape:", X_train_ready.shape)
print("Processed testing dataset shape:", X_test_processed.shape)`,
        codeLang: "python",
        stageLink: "final"
      },
      {
        num: 26,
        title: "Save and download the cleaned dataset",
        body: "Export X_train_ready to Titanic_Cleaned_Dataset.csv and trigger a browser download from Google Colab.",
        code: `X_train_ready.to_csv('Titanic_Cleaned_Dataset.csv', index=False)
print("Dataset saved successfully!")

from google.colab import files
files.download('Titanic_Cleaned_Dataset.csv')`,
        codeLang: "python",
        stageLink: "final"
      }
    ]
  }
];

window.VIVA_QUESTIONS = [
  {
    q: "Why should we not immediately delete all rows containing missing values?",
    a: "Deleting rows can discard valuable information present in the other columns of those records. Imputation fills missing entries with suitable statistical estimates while keeping the records."
  },
  {
    q: "What is a dataset?",
    a: "A structured collection of records (rows) and attributes (columns)."
  },
  {
    q: "What is a missing value?",
    a: "Information that is unavailable or unrecorded for a particular cell, commonly represented as NaN (Not a Number) in Pandas."
  },
  {
    q: "Why do we use median imputation?",
    a: "To replace missing numerical values without being heavily distorted by extreme outliers (such as very high fares or ages)."
  },
  {
    q: "What is mode?",
    a: "The most frequently occurring value in a column, used via strategy='most_frequent' to fill missing categorical values."
  },
  {
    q: "Why do we use OneHotEncoder?",
    a: "To convert categorical text or class labels into separate binary (0/1) numerical columns that machine learning models can process."
  },
  {
    q: "Why do we use StandardScaler?",
    a: "To standardize numerical features onto a common scale (mean 0, standard deviation 1) using Z = (X - mu) / sigma."
  },
  {
    q: "What is X?",
    a: "The matrix of input features used to make predictions (age, sibSp, parch, fare, pclass, sex, embarked)."
  },
  {
    q: "What is y?",
    a: "The target variable we want a future model to predict (survived)."
  },
  {
    q: "Why do we split data into train and test sets?",
    a: "So a machine learning model is trained on one portion of data (80%) and evaluated fairly on separate unseen data (20%)."
  },
  {
    q: "What is data leakage?",
    a: "Unintended use of information from test data during training or preprocessing, such as computing imputation medians or scaling parameters before train_test_split."
  }
];
