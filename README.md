# Comp-Pulse

## Overview

Comp-Pulse is a modern, high-performance competition directory and tracking utility. It aggregates free-to-enter draws, quizzes, and competitions across the UK market, serving both 'power compers' and casual users with a fast and elegant interface.

## Project Structure

The project is structured as an Angular Monorepo Workspace:

```
comp-pulse/
├── apps/
│   ├── comp-pulse-public/
│   │   ├── src/
│   │   │   ├── app/
│   │   │   │   ├── components/
│   │   │   │   ├── services/
│   │   │   │   ├── signals/
│   │   │   │   ├── models/
│   │   │   │   └── store/  # NgRx store for state management
│   │   │   ├── specs/
│   │   │   └── e2e/
│   │   └── package.json
│   ├── comp-pulse-backoffice/
│   │   ├── src/
│   │   │   ├── app/
│   │   │   │   ├── components/
│   │   │   │   ├── services/
│   │   │   │   ├── signals/
│   │   │   │   ├── models/
│   │   │   │   └── store/  # NgRx store for state management
│   │   │   ├── specs/
│   │   │   └── e2e/
│   │   └── package.json
├── libs/
│   └── shared-models/
│       ├── index.ts
│       └── models/
├── database/
│   ├── docker-compose.yml
│   ├── schema.sql
│   └── functions/
│       └── index.ts
├── workers/
│   ├── agent.ts
│   └── package.json
├── project-context.md
└── README.md
```

## Setup Instructions

1. Clone the repository:
   ```sh
   git clone https://github.com/your-username/comp-pulse.git
   ```
2. Navigate to the project directory:
   ```sh
   cd comp-pulse
   ```
3. Install dependencies:
   ```sh
   npm install
   ```
4. Start the development server:
   ```sh
   npm start
   ```
5. Access the application in your browser at `http://localhost:4200`.

## Contributing

Contributions are welcome! Please open an issue or submit a pull request.

## License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.